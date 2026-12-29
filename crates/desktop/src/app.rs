//! The Ghostlight window as a program (ADR-0199 Decisions 1, 7, 10, 11 and 14, and its amendment
//! of 2026-10-15).
//!
//! The shell opens the `desktop` stream to the running service, which hands it the workbench
//! address, the bearer for the workbench page and the tray to draw, and sends a new tray whenever
//! it changes. The window is a webview on that address. The shell decides nothing about
//! Ghostlight: a tray choice is reported to the service, and what the service asks afterwards is
//! carried out here and on the event-loop thread: show the window (at a section of the page), show
//! a notice, open a link or a folder, pick a file. Each act is answered with its result.
//!
//! The stream is opened first, before the display is initialised or anything is built, so that a
//! shell that cannot run can say why: [`preflight`] asks the display, the web view runtime and, for
//! a `--tray` shell, the tray host, and a missing one is reported to the service as `unavailable`
//! before the shell ends. A window that cannot be built later is reported the same way and the
//! shell stays with its tray. The person closing the window is reported as `closed`.
//!
//! The shell's own life is decided by [`Machine`](crate::machine::Machine), a pure state machine.
//! This module is its glue: it carries out the machine's effects (open the stream on a worker
//! thread, show a screen, exit), feeds it what happens (the stream opened or ended, the time came,
//! a button was pressed) and answers its questions from the real world. A screen is either the
//! workbench or one of the shell's four states (`states`). A new workbench frame, after a service
//! restart, rebuilds the window's webview with the new origin and bearer.
//!
//! With a tray, closing the window keeps the process and the tray opens it again; the tray's
//! tooltip says the state while there is no workbench, and only Open can be chosen. Without one,
//! losing the window ends the shell once it has attached, whether the person closed it or the
//! renderer failed, so no invisible process stays behind.
//!
//! One listener owns the end of the session (`session`). Its callback arms the fallback exit
//! first and posts one event, and the shell then stops. Nothing starts once the session is ending.
//!
//! The pure parts (the tray action, the exit rule, the preflight) are unit tested. [`run`] is native glue that
//! opens a window, so it is checked live and never in `cargo test`.

use std::ffi::OsStr;
use std::path::PathBuf;
use std::process::ExitCode;
use std::rc::Rc;
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

use ghostlight_relay::os::session::SessionListener;
use ghostlight_relay::protocol::StartReason;
use ghostlight_relay::{home, spawn};
use tao::event::{Event, StartCause, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy, EventLoopWindowTarget};

use crate::link::{open_link, ActOutcome, DesktopFrame, Link, LinkEnd, LinkError, NativeAct};
use crate::link::{ShellView, TrayItemId, UnavailableReason, Workbench};
use crate::machine::{self, Answer, Effect, Image, Machine, Outside, Screen};
use crate::native::{self, ThisComputer};
use crate::session::{self, Session, ThisSession};
use crate::states::{StateButton, StateScreen};
use crate::tray::{Taskbar, Tray, TrayEvent, TrayModel};
use crate::webview::{runtime_available, Profile};
use crate::window::{
    self, Callbacks, Content, LifecycleEvent, ShellWindow, WindowAct, WindowError, WindowLifecycle,
    WindowState,
};
use crate::{Launch, UPDATING_ARGUMENT};

/// The exit code of a session with no display.
pub const EXIT_NO_DISPLAY: u8 = 3;

/// The exit code of a computer with no web view runtime.
pub const EXIT_NO_WEBVIEW: u8 = 4;

/// The exit code of a tray shell on a desktop with no tray host: it ends with success, because
/// there is nothing for it to show and nothing went wrong.
pub const EXIT_NO_TRAY: u8 = 0;

/// The exit code of a failure that is not a missing display or web view.
const EXIT_FAILURE: u8 = 1;

/// How long the shell waits after its last report before it ends.
///
/// A report written just before the shell closes the stream can be discarded unread when the
/// service is busy at that moment, and the service would then not know why the shell left. The
/// pause is short, and it only happens on the way out.
const LAST_REPORT_LINGER: Duration = Duration::from_millis(300);

/// The file name of the shell in `bin`.
#[cfg(windows)]
const SHELL_EXECUTABLE_NAME: &str = "ghostlight-desktop.exe";

/// The file name of the shell in `bin`.
#[cfg(not(windows))]
const SHELL_EXECUTABLE_NAME: &str = "ghostlight-desktop";

/// The name of the thread that opens the stream to the service.
const OPEN_THREAD_NAME: &str = "ghostlight-desktop-open";

/// The name of the thread that wakes the event loop when the machine's next try is due.
const ALARM_THREAD_NAME: &str = "ghostlight-desktop-alarm";

/// What the shell asks about the computer it runs on before it builds anything.
pub trait Probe {
    /// Whether a display is reachable; initialises it where the toolkit needs that.
    fn display(&self) -> Result<(), WindowError>;

    /// Whether the web view runtime the window needs is installed.
    fn webview(&self) -> bool;

    /// Whether the desktop can show a tray icon.
    fn tray_host(&self) -> bool;
}

/// Why the shell cannot start on this computer, and how it ends.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Missing {
    /// What is missing, as the service is told.
    pub reason: UnavailableReason,
    /// The exit code of the shell.
    pub exit: u8,
    /// The line written to standard error.
    pub detail: String,
}

/// Decide whether the shell can run as `launch` says on the computer `probe` describes.
///
/// The display comes first, then the web view runtime, and then, for a `--tray` shell only, the
/// tray host: a shell a person started has a window and goes without an icon, while one started
/// for the icon has no use without it.
pub fn preflight(launch: Launch, probe: &dyn Probe) -> Result<(), Missing> {
    if let Err(error) = probe.display() {
        return Err(Missing {
            reason: UnavailableReason::NoDisplay,
            exit: EXIT_NO_DISPLAY,
            detail: error.to_string(),
        });
    }
    if !probe.webview() {
        return Err(Missing {
            reason: UnavailableReason::NoWebview,
            exit: EXIT_NO_WEBVIEW,
            detail: "the web view runtime is not installed".to_owned(),
        });
    }
    if launch == Launch::Tray && !probe.tray_host() {
        return Err(Missing {
            reason: UnavailableReason::NoTray,
            exit: EXIT_NO_TRAY,
            detail: "this desktop shows no tray icons".to_owned(),
        });
    }
    Ok(())
}

/// The computer the shell runs on.
struct ThisPlace;

impl Probe for ThisPlace {
    fn display(&self) -> Result<(), WindowError> {
        window::init_display()
    }

    fn webview(&self) -> bool {
        runtime_available()
    }

    fn tray_host(&self) -> bool {
        crate::tray::host_available()
    }
}

/// What a tray choice asks the shell to do.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrayAction {
    /// Show the window.
    OpenWindow,
    /// Tell the service the person chose this entry.
    Report(TrayItemId),
}

impl TrayAction {
    /// The entry the service is told the person chose. A person who opens the window from the
    /// tray is told to the service as the `open` entry, however the shell got the request: the
    /// service cannot see a window the shell builds for itself.
    #[must_use]
    pub fn reported(self) -> TrayItemId {
        match self {
            Self::OpenWindow => TrayItemId::Open,
            Self::Report(item) => item,
        }
    }
}

/// What a tray event asks for, if anything. A left click on the icon opens the window.
pub fn tray_action(event: &TrayEvent) -> Option<TrayAction> {
    match event {
        TrayEvent::Activate => Some(TrayAction::OpenWindow),
        TrayEvent::Item(id) => match TrayItemId::parse(id)? {
            TrayItemId::Open => Some(TrayAction::OpenWindow),
            item => Some(TrayAction::Report(item)),
        },
    }
}

/// Whether the shell has a reason to keep running. A tray can always open the window again, and a
/// shell that has not attached yet has not had its first chance to show anything. Without a tray,
/// a shell whose window is gone has nothing left for a person to use, and it would hold the
/// service's desktop place while invisible, so it ends.
fn goes_on(has_tray: bool, window: WindowState, attached_before: bool) -> bool {
    has_tray || window != WindowState::Absent || !attached_before
}

/// What reaches the event loop from outside it.
enum ShellEvent {
    /// The user used the tray.
    Tray(TrayEvent),
    /// An attempt to open the stream ended.
    Opened(Result<(Link, Workbench), LinkError>),
    /// The service asked for something: to show the window, a notice, or an act.
    Service {
        /// The stream it came on.
        generation: u64,
        /// What it asked.
        request: DesktopFrame,
    },
    /// A stream ended.
    LinkEnded {
        /// The stream.
        generation: u64,
        /// How it ended.
        end: LinkEnd,
    },
    /// An act the service asked for has ended, possibly long after it was carried out: a file
    /// dialog ends when the person decides.
    ActDone {
        /// The stream it was asked on.
        generation: u64,
        /// The act, as the service numbered it.
        id: u64,
        /// How it ended.
        outcome: ActOutcome,
    },
    /// A button of a state screen was pressed.
    Pressed(StateButton),
    /// The session is ending.
    SessionEnding,
    /// The webview's renderer process ended.
    #[cfg(target_os = "linux")]
    RendererLost,
    /// The machine's next try is due ([`Alarm`]).
    Wake,
    /// The taskbar turned light (`true`) or dark.
    #[cfg(windows)]
    TaskbarLight(bool),
}

/// Wakes the event loop when the machine's next try is due.
///
/// On Linux `tao` treats `ControlFlow::WaitUntil` as a plain wait: the loop blocks in GTK until
/// some other event arrives, not at the deadline. With the window open the web view wakes it often
/// enough. With only the tray icon nothing does, so a shell that lost its service tried again only
/// when a stray event came (18 s on test-01), while presence started a second shell and showed its
/// window. The shell keeps its own clock instead: one thread sleeps until the latest deadline it
/// was given and posts [`ShellEvent::Wake`], and posting wakes the loop.
struct Alarm {
    deadlines: mpsc::Sender<Instant>,
    /// The deadline last sent, so an unchanged one is not sent again.
    armed: Option<Instant>,
}

impl Alarm {
    /// Starts the alarm's thread, which calls `wake` at each deadline it reaches.
    fn start(wake: impl Fn() + Send + 'static) -> std::io::Result<Self> {
        let (deadlines, inbox) = mpsc::channel::<Instant>();
        thread::Builder::new()
            .name(ALARM_THREAD_NAME.to_owned())
            .spawn(move || {
                let Ok(mut deadline) = inbox.recv() else {
                    return;
                };
                loop {
                    match inbox.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
                        Ok(newer) => deadline = newer,
                        Err(RecvTimeoutError::Timeout) => {
                            wake();
                            match inbox.recv() {
                                Ok(next) => deadline = next,
                                Err(_) => return,
                            }
                        }
                        Err(RecvTimeoutError::Disconnected) => return,
                    }
                }
            })?;
        Ok(Self {
            deadlines,
            armed: None,
        })
    }

    /// Wake the loop at `at`. A deadline already armed is not sent again; `None` asks for nothing,
    /// and a wake that comes anyway only makes the loop look at the machine once more.
    fn set(&mut self, at: Option<Instant>) {
        if let Some(deadline) = at.filter(|deadline| self.armed != Some(*deadline)) {
            let _ = self.deadlines.send(deadline);
        }
        self.armed = at;
    }
}

/// What a shell shows, as its opening says: its window while the window is open, and before the
/// first attach the window a person's start is about to open; otherwise only the tray icon.
fn view_of(window_open: bool, attached_before: bool, launch: Launch) -> ShellView {
    if window_open || (!attached_before && launch != Launch::Tray) {
        ShellView::Window
    } else {
        ShellView::Tray
    }
}

fn post(proxy: &EventLoopProxy<ShellEvent>, event: ShellEvent) {
    // A closed loop has nothing left to tell.
    let _ = proxy.send_event(event);
}

/// The questions the machine asks of the real world.
struct ThisWorld {
    session: ThisSession,
}

impl Outside for ThisWorld {
    fn may_start_process(&self) -> bool {
        self.session.may_start_process()
    }

    fn start_service(&mut self, reason: StartReason) -> std::io::Result<()> {
        spawn::start_service(reason)
    }

    fn relaunch_updating(&mut self) -> std::io::Result<()> {
        // The path comes from the Ghostlight home, never from this process's own image: this image
        // may be the one the deploy moved aside.
        crate::desktop_launch::start(
            &home::bin()?.join(SHELL_EXECUTABLE_NAME),
            &[OsStr::new(UPDATING_ARGUMENT)],
            &home::home()?,
        )
        .map(|_| ())
    }

    fn bin_image(&self) -> Option<Image> {
        Image::of(&home::bin().ok()?.join(SHELL_EXECUTABLE_NAME))
    }
}

/// The state the event loop carries.
struct Shell {
    launch: Launch,
    /// Whether the desktop can show a tray icon.
    tray_host: bool,
    /// How the first attempt to open the stream ended, made before the display was initialised.
    /// The machine's first request to open the stream takes it.
    first_open: Option<Result<(Link, Workbench), LinkError>>,
    machine: Machine,
    world: ThisWorld,
    lifecycle: WindowLifecycle,
    window: Option<ShellWindow>,
    // Held so the icon stays in the notification area.
    tray: Option<Tray>,
    /// The taskbar the icon is drawn for.
    taskbar: Taskbar,
    /// The tray the current service described, whatever the screen.
    tray_model: Option<TrayModel>,
    workbench: Option<Workbench>,
    link: Option<Link>,
    /// Names the stream in `link`, so a late event of an older stream is ignored.
    generation: u64,
    home: PathBuf,
    profile: Profile,
    /// The section the service asked the window to open at, until a window shows it.
    requested: Option<String>,
    /// Reaches the event loop from callbacks that end after the call that started them.
    proxy: EventLoopProxy<ShellEvent>,
    /// Wakes the loop when the machine's next try is due; `None` if its thread could not start.
    alarm: Option<Alarm>,
    session: ThisSession,
    /// Set when the shell is to end.
    exiting: bool,
    // Held so the shell keeps hearing the end of the session.
    _listener: Option<SessionListener>,
}

impl Shell {
    /// Whether the shell still has a tray or a window, or has yet to attach.
    fn goes_on(&self) -> bool {
        goes_on(
            self.tray.is_some(),
            self.lifecycle.state(),
            self.machine.has_attached(),
        )
    }

    /// Feeds the machine one event and carries out what it answers.
    fn feed(&mut self, event: machine::Event, target: &EventLoopWindowTarget<ShellEvent>) {
        let effects = self.machine.on(event, Instant::now(), &mut self.world);
        self.dispatch(effects, target);
    }

    fn dispatch(&mut self, effects: Vec<Effect>, target: &EventLoopWindowTarget<ShellEvent>) {
        for effect in effects {
            match effect {
                Effect::Open => self.open_stream(),
                Effect::Show { screen, present } => self.show_screen(screen, present, target),
                Effect::Exit => self.exiting = true,
            }
        }
    }

    /// Tries to open the stream on a thread of its own, since the attempt may wait for the
    /// service for several seconds. The first attempt was made before the display was
    /// initialised, and its answer is used instead of asking again.
    fn open_stream(&mut self) {
        if let Some(opened) = self.first_open.take() {
            post(&self.proxy, ShellEvent::Opened(opened));
            return;
        }
        let home = self.home.clone();
        let proxy = self.proxy.clone();
        let view = view_of(
            self.lifecycle.is_open(),
            self.machine.has_attached(),
            self.launch,
        );
        let spawned = thread::Builder::new()
            .name(OPEN_THREAD_NAME.to_owned())
            .spawn(move || post(&proxy, ShellEvent::Opened(open_link(&home, view))));
        if let Err(error) = spawned {
            eprintln!("ghostlight-desktop: {error}");
            post(&self.proxy, ShellEvent::Opened(Err(LinkError::Io(error))));
        }
    }

    /// The stream opened and handed over a workbench.
    fn attach(
        &mut self,
        link: Link,
        workbench: Workbench,
        target: &EventLoopWindowTarget<ShellEvent>,
    ) {
        self.generation += 1;
        let generation = self.generation;
        let ended = self.proxy.clone();
        let asked = self.proxy.clone();
        let reading = link.spawn_reader(
            move |request| {
                post(
                    &asked,
                    ShellEvent::Service {
                        generation,
                        request,
                    },
                )
            },
            move |end| post(&ended, ShellEvent::LinkEnded { generation, end }),
        );
        if let Err(error) = reading {
            eprintln!("ghostlight-desktop: {error}");
            self.feed(machine::Event::Opened(Answer::NoAnswer), target);
            return;
        }
        self.workbench = Some(workbench.clone());
        self.link = Some(link);
        self.set_tray_model(workbench.tray);
        self.feed(machine::Event::Opened(Answer::Attached), target);
    }

    /// Adopts the tray the service described: builds the icon when there is none and the desktop
    /// can show one, and makes the icon say it.
    ///
    /// A tray that cannot be built is reported to the service as `unavailable` and ends a shell
    /// that was started for the icon alone. A shell a person started goes on with its window.
    fn set_tray_model(&mut self, model: TrayModel) {
        if self.tray.is_none() && self.tray_host {
            match Tray::build(&model, self.taskbar) {
                Ok(tray) => self.tray = Some(tray),
                Err(error) => {
                    eprintln!("ghostlight-desktop: {error}");
                    if self.launch == Launch::Tray {
                        self.report_unavailable(UnavailableReason::NoTray);
                        thread::sleep(LAST_REPORT_LINGER);
                        self.exiting = true;
                    }
                }
            }
        }
        self.tray_model = Some(model);
        self.sync_tray();
    }

    /// Makes the tray say what the shell shows.
    fn sync_tray(&mut self) {
        let Some(model) = &self.tray_model else {
            return;
        };
        let shown = match self.machine.screen() {
            Some(Screen::State(state)) => model.while_without_service(state.words()),
            Some(Screen::Workbench) | None => model.clone(),
        };
        let Some(tray) = &mut self.tray else {
            return;
        };
        if let Err(error) = tray.show(&shown) {
            eprintln!("ghostlight-desktop: {error}");
        }
    }

    /// Redraws the icon for a taskbar that turned light or dark, at the primary monitor's scale
    /// as it is now.
    #[cfg(windows)]
    fn taskbar_changed(&mut self, light: bool, target: &EventLoopWindowTarget<ShellEvent>) {
        self.taskbar = Taskbar::new(light, primary_scale(target));
        let Some(tray) = &mut self.tray else {
            return;
        };
        if let Err(error) = tray.set_taskbar(self.taskbar) {
            eprintln!("ghostlight-desktop: {error}");
        }
    }

    /// Tells the service that the shell cannot show something.
    fn report_unavailable(&self, reason: UnavailableReason) {
        let Some(link) = &self.link else { return };
        if let Err(error) = link.send_unavailable(reason) {
            eprintln!("ghostlight-desktop: {error}");
        }
    }

    /// Tells the service that the person closed the window, and whether the shell stays.
    fn report_closed(&self, stays: bool) {
        let Some(link) = &self.link else { return };
        if let Err(error) = link.send_closed(stays) {
            eprintln!("ghostlight-desktop: {error}");
        }
    }

    /// What the window shows for `screen`, or `None` for a workbench the service has not handed
    /// over.
    fn content_for(&self, screen: Screen) -> Option<Content> {
        match (screen, &self.workbench) {
            (Screen::State(state), _) => Some(Content::State(state)),
            (Screen::Workbench, Some(workbench)) => Some(Content::Workbench {
                start_url: native::start_url(&workbench.url, self.requested.as_deref()),
                origin: workbench.origin().to_owned(),
                bearer: workbench.bearer.clone(),
            }),
            (Screen::Workbench, None) => None,
        }
    }

    /// Shows `screen`, opening the window first when `present` and it is not open.
    fn show_screen(
        &mut self,
        screen: Screen,
        present: bool,
        target: &EventLoopWindowTarget<ShellEvent>,
    ) {
        self.sync_tray();
        if self.window.is_some() {
            let Some(content) = self.content_for(screen) else {
                return;
            };
            let is_workbench = matches!(content, Content::Workbench { .. });
            let shown = self
                .window
                .as_mut()
                .map(|window| window.show(content, &mut self.profile));
            match shown {
                Some(Ok(())) if is_workbench => self.requested = None,
                Some(Err(error)) => {
                    eprintln!("ghostlight-desktop: {error}");
                    self.window = None;
                    self.apply(LifecycleEvent::Destroyed, target);
                }
                Some(Ok(())) | None => {}
            }
        } else if present && self.lifecycle.state() == WindowState::Absent {
            // The service may follow a person's start with a show at an address: the window this
            // builds answers it, rather than being replaced the moment it exists.
            let act = self.lifecycle.open_on_own(Instant::now());
            self.carry_out(act, target);
        }
    }

    fn apply(&mut self, event: LifecycleEvent, target: &EventLoopWindowTarget<ShellEvent>) {
        let act = self.lifecycle.on(event);
        self.carry_out(act, target);
    }

    /// Does what the lifecycle decided about the window.
    fn carry_out(&mut self, act: Option<WindowAct>, target: &EventLoopWindowTarget<ShellEvent>) {
        match act {
            Some(WindowAct::Create) => self.create_window(target),
            Some(WindowAct::Focus) => {
                if let Some(window) = &self.window {
                    window.focus();
                    if let Some(address) = self.requested.take() {
                        window.go_to(&address);
                    }
                }
            }
            Some(WindowAct::Destroy) => {
                self.window = None;
                // Dropped, so gone: see `WindowAct::Destroy`.
                self.apply(LifecycleEvent::Destroyed, target);
            }
            None => {}
        }
    }

    fn create_window(&mut self, target: &EventLoopWindowTarget<ShellEvent>) {
        if let Err(error) = self.profile.prepare() {
            eprintln!("ghostlight-desktop: the window's storage folder cannot be made: {error}");
            self.apply(LifecycleEvent::Destroyed, target);
            return;
        }
        let content = self
            .machine
            .screen()
            .and_then(|screen| self.content_for(screen))
            .unwrap_or(Content::State(StateScreen::Starting));
        let is_workbench = matches!(content, Content::Workbench { .. });
        let pressed = self.proxy.clone();
        #[cfg(target_os = "linux")]
        let lost = self.proxy.clone();
        let callbacks = Callbacks {
            pressed: Rc::new(move |button| post(&pressed, ShellEvent::Pressed(button))),
            #[cfg(target_os = "linux")]
            renderer_lost: Rc::new(move || post(&lost, ShellEvent::RendererLost)),
        };
        match ShellWindow::create(target, &mut self.profile, content, callbacks) {
            Ok(window) => {
                if is_workbench {
                    self.requested = None;
                }
                window.focus();
                self.window = Some(window);
            }
            Err(error) => {
                eprintln!("ghostlight-desktop: {error}");
                self.apply(LifecycleEvent::Destroyed, target);
                // Preflight found the runtime, so the service hears that the build failed, never
                // that the runtime is missing, and words the tooltip.
                self.report_unavailable(UnavailableReason::WindowFailed);
            }
        }
    }

    /// Brings the window forward, opening it first when it is not open, at `address` when the
    /// service gave a safe one.
    ///
    /// A show that answers a tray Open which already built the window (or is replacing it) opens
    /// nothing again: the page was built for this click and, while setup is incomplete, shows
    /// setup by itself. A replacement still pending takes the address.
    fn show(&mut self, address: Option<String>, target: &EventLoopWindowTarget<ShellEvent>) {
        let answers = self.lifecycle.answers_own_open(Instant::now());
        if let Some(address) = address.filter(|address| native::is_safe_address(address)) {
            if !answers || !self.lifecycle.is_open() {
                self.requested = Some(address);
            }
        }
        if !answers {
            self.apply(LifecycleEvent::OpenRequested, target);
        }
    }

    /// Carries out a tray Open.
    fn open_from_tray(&mut self, target: &EventLoopWindowTarget<ShellEvent>) {
        let act = self.lifecycle.open_on_own(Instant::now());
        self.carry_out(act, target);
    }

    /// Carries out what the service asked for.
    fn serve(&mut self, request: DesktopFrame, target: &EventLoopWindowTarget<ShellEvent>) {
        match request {
            DesktopFrame::Show { address } => self.show(address, target),
            DesktopFrame::TrayModel { model } => self.set_tray_model(model),
            DesktopFrame::Notice { title, body } => native::show_notice(title, body),
            DesktopFrame::Act { id, act } => {
                let computer = ThisComputer {
                    parent: self.window.as_ref().map(ShellWindow::native_window),
                };
                let proxy = self.proxy.clone();
                let generation = self.generation;
                native::carry_out(
                    &act,
                    &self.session,
                    &computer,
                    Box::new(move |outcome| {
                        post(
                            &proxy,
                            ShellEvent::ActDone {
                                generation,
                                id,
                                outcome,
                            },
                        );
                    }),
                );
            }
            _ => {}
        }
    }

    fn report(&self, item: TrayItemId) {
        let Some(link) = &self.link else { return };
        if let Err(error) = link.send_tray(item) {
            eprintln!("ghostlight-desktop: {error}");
        }
    }

    /// A button of a state screen was pressed.
    fn pressed(&mut self, button: StateButton, target: &EventLoopWindowTarget<ShellEvent>) {
        match button {
            StateButton::Start => self.feed(machine::Event::StartPressed, target),
            StateButton::Diagnostics => self.show_diagnostics(),
        }
    }

    /// Opens the folder of diagnostics, or the Ghostlight folder when diagnostics never ran.
    fn show_diagnostics(&self) {
        let folder = home::diagnostics_dir()
            .ok()
            .filter(|folder| folder.is_dir())
            .unwrap_or_else(|| self.home.clone());
        let Some(path) = folder.to_str() else { return };
        let computer = ThisComputer {
            parent: self.window.as_ref().map(ShellWindow::native_window),
        };
        native::carry_out(
            &NativeAct::OpenFolder {
                path: path.to_owned(),
            },
            &self.session,
            &computer,
            Box::new(|_| {}),
        );
    }

    fn handle(
        &mut self,
        event: Event<'_, ShellEvent>,
        target: &EventLoopWindowTarget<ShellEvent>,
        flow: &mut ControlFlow,
    ) {
        match event {
            Event::NewEvents(StartCause::Init) => self.feed(machine::Event::Started, target),
            Event::WindowEvent {
                window_id,
                event: WindowEvent::CloseRequested,
                ..
            } if self.window.as_ref().is_some_and(|w| w.id() == window_id) => {
                // Only a person closes a window this way: an update, a crash and the loss of the
                // renderer end it by other roads, and the service explains the icon only for this.
                let stays = self.tray.is_some();
                self.report_closed(stays);
                if stays {
                    self.apply(LifecycleEvent::CloseRequested, target);
                } else {
                    thread::sleep(LAST_REPORT_LINGER);
                    self.exiting = true;
                }
            }
            Event::WindowEvent {
                window_id,
                event: WindowEvent::Focused(false),
                ..
            } if self.window.as_ref().is_some_and(|w| w.id() == window_id) => {
                self.apply(LifecycleEvent::FocusLost, target);
            }
            // The shell reports the windows it drops itself. A report for the window it still holds
            // means that window ended some other way.
            Event::WindowEvent {
                window_id,
                event: WindowEvent::Destroyed,
                ..
            } if self.window.as_ref().is_some_and(|w| w.id() == window_id) => {
                self.window = None;
                self.apply(LifecycleEvent::Destroyed, target);
            }
            Event::UserEvent(ShellEvent::Tray(event)) => {
                if let Some(action) = tray_action(&event) {
                    // Told first, so a window that cannot be built answers `unavailable` after it.
                    self.report(action.reported());
                    if action == TrayAction::OpenWindow {
                        self.open_from_tray(target);
                    }
                }
            }
            Event::UserEvent(ShellEvent::Opened(opened)) => match opened {
                Ok((link, workbench)) => self.attach(link, workbench, target),
                Err(error) => self.feed(machine::Event::Opened(Answer::from(&error)), target),
            },
            Event::UserEvent(ShellEvent::Service {
                generation,
                request,
            }) if generation == self.generation => self.serve(request, target),
            Event::UserEvent(ShellEvent::LinkEnded { generation, end })
                if generation == self.generation =>
            {
                self.link = None;
                let window_open = self.lifecycle.is_open();
                self.feed(machine::Event::Ended { end, window_open }, target);
            }
            Event::UserEvent(ShellEvent::ActDone {
                generation,
                id,
                outcome,
            }) if generation == self.generation => {
                if let Some(link) = &self.link {
                    if let Err(error) = link.send_act_result(id, outcome) {
                        eprintln!("ghostlight-desktop: {error}");
                    }
                }
            }
            Event::UserEvent(ShellEvent::Pressed(button)) => self.pressed(button, target),
            Event::UserEvent(ShellEvent::SessionEnding) => self.exiting = true,
            #[cfg(windows)]
            Event::UserEvent(ShellEvent::TaskbarLight(light)) => {
                self.taskbar_changed(light, target)
            }
            #[cfg(target_os = "linux")]
            Event::UserEvent(ShellEvent::RendererLost) => {
                self.apply(LifecycleEvent::RendererLost, target);
            }
            Event::LoopDestroyed => {
                // The loop's own teardown would drop the tray and the window, but the process
                // ends first. Drop them here so Windows removes the notification icon.
                self.window = None;
                self.tray = None;
            }
            _ => {}
        }
        if self
            .machine
            .wake_at()
            .is_some_and(|at| at <= Instant::now())
        {
            self.feed(machine::Event::Tick, target);
        }
        let wake = self.machine.wake_at();
        if let Some(alarm) = &mut self.alarm {
            alarm.set(wake);
        }
        *flow = if self.exiting || !self.goes_on() {
            ControlFlow::Exit
        } else {
            wake.map_or(ControlFlow::Wait, ControlFlow::WaitUntil)
        };
    }
}

/// The scale factor of the primary monitor, whose taskbar holds the icon; 100% when there is none.
fn primary_scale(target: &EventLoopWindowTarget<ShellEvent>) -> f64 {
    target
        .primary_monitor()
        .map_or(1.0, |monitor| monitor.scale_factor())
}

/// Runs the shell as `launch` says: opens the stream to the service, prepares the display, asks
/// whether this computer can run the shell, hears the end of the session, and lets the machine
/// show what the service hands over. Returns only when the shell cannot start; otherwise the
/// process ends from the event loop.
///
/// A computer that cannot run the shell is reported to the service, when it answered, before the
/// shell ends; one line goes to standard error either way. With no Ghostlight folder it writes one
/// line and returns a failure.
pub fn run(launch: Launch) -> ExitCode {
    window::apply_renderer_policy();
    window::prepare_identity();
    native::prepare_identity();
    let home = match home::home() {
        Ok(home) => home,
        Err(error) => {
            eprintln!("ghostlight-desktop: the Ghostlight folder cannot be found: {error}");
            return ExitCode::from(EXIT_FAILURE);
        }
    };
    // First, so that a shell that cannot run can say why.
    let first_open = open_link(&home, view_of(false, false, launch));
    if let Err(missing) = preflight(launch, &ThisPlace) {
        eprintln!("ghostlight-desktop: {}", missing.detail);
        if let Ok((link, _)) = &first_open {
            let _ = link.send_unavailable(missing.reason);
            thread::sleep(LAST_REPORT_LINGER);
        }
        return ExitCode::from(missing.exit);
    }
    let event_loop = EventLoopBuilder::<ShellEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let light = crate::tray::taskbar_is_light();
    let taskbar = Taskbar::new(light, primary_scale(&event_loop));
    #[cfg(windows)]
    {
        let taskbar_proxy = proxy.clone();
        if let Err(error) = crate::tray::watch_taskbar(light, move |light| {
            post(&taskbar_proxy, ShellEvent::TaskbarLight(light));
        }) {
            eprintln!("ghostlight-desktop: {error}");
        }
    }
    let ending = Mutex::new(proxy.clone());
    let listener = match session::listen(move || {
        if let Ok(proxy) = ending.lock() {
            post(&proxy, ShellEvent::SessionEnding);
        }
    }) {
        Ok(listener) => Some(listener),
        Err(error) => {
            eprintln!("ghostlight-desktop: {error}");
            None
        }
    };
    let tray_proxy = Mutex::new(proxy.clone());
    crate::tray::install_events(move |event| {
        if let Ok(proxy) = tray_proxy.lock() {
            post(&proxy, ShellEvent::Tray(event));
        }
    });
    // Read once, before anything can replace the file: a deploy moves the running image aside.
    let image = std::env::current_exe().ok().and_then(|path| {
        // With an explicit ELF interpreter /proc/self/exe names the loader.
        // Compare the installed shell on update, never the loader's image.
        #[cfg(target_os = "linux")]
        if let Ok(bin) = home::bin() {
            let shell = bin.join(SHELL_EXECUTABLE_NAME);
            let command = crate::desktop_launch::command(&shell);
            if command.len() > 1 && command[0].canonicalize().ok().as_ref() == Some(&path) {
                return Image::of(&shell);
            }
        }
        Image::of(&path)
    });
    let alarm_proxy = proxy.clone();
    let alarm = Alarm::start(move || post(&alarm_proxy, ShellEvent::Wake))
        .inspect_err(|error| eprintln!("ghostlight-desktop: {error}"))
        .ok();
    let mut shell = Shell {
        launch,
        tray_host: ThisPlace.tray_host(),
        first_open: Some(first_open),
        machine: Machine::new(launch, image, Instant::now()),
        world: ThisWorld {
            session: ThisSession,
        },
        lifecycle: WindowLifecycle::for_platform(),
        window: None,
        tray: None,
        taskbar,
        tray_model: None,
        workbench: None,
        link: None,
        generation: 0,
        profile: Profile::new(&home),
        home,
        requested: None,
        proxy,
        alarm,
        session: ThisSession,
        exiting: false,
        _listener: listener,
    };
    event_loop.run(move |event, target, flow| shell.handle(event, target, flow))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The shell tells the service it shows its window exactly while the window is open or a person
    /// started it, so status never claims a window a crashed shell left behind (commit 17ec7571).
    #[test]
    fn a_shell_says_it_shows_its_window_while_it_is_open_or_a_person_started_it() {
        assert_eq!(view_of(false, false, Launch::Person), ShellView::Window);
        assert_eq!(view_of(false, false, Launch::Updating), ShellView::Window);
        assert_eq!(view_of(false, false, Launch::Tray), ShellView::Tray);
        assert_eq!(
            view_of(true, true, Launch::Tray),
            ShellView::Window,
            "reconnecting, window open"
        );
        assert_eq!(
            view_of(false, true, Launch::Person),
            ShellView::Tray,
            "reconnecting, window closed"
        );
    }

    /// A shell with only its tray reconnects on its own clock: the alarm wakes at the latest
    /// deadline it was given, once per deadline, and at once for one already due (commit da28f0f1).
    #[test]
    fn the_alarm_wakes_at_the_latest_deadline_it_was_given() {
        const PATIENCE: Duration = Duration::from_secs(2);
        let (woke, wakes) = mpsc::channel::<Instant>();
        let mut alarm = Alarm::start(move || {
            let _ = woke.send(Instant::now());
        })
        .unwrap();
        let start = Instant::now();
        let soon = start + Duration::from_millis(80);
        alarm.set(Some(start + Duration::from_secs(60)));
        alarm.set(Some(soon));
        alarm.set(Some(soon));
        let at = wakes
            .recv_timeout(PATIENCE)
            .expect("the earlier deadline replaced the later one");
        assert!(at >= soon, "not before the deadline");

        let next = Instant::now() + Duration::from_millis(50);
        alarm.set(Some(next));
        assert!(
            wakes
                .recv_timeout(PATIENCE)
                .expect("the next deadline wakes")
                >= next,
            "one wake for one deadline: the next wake is the next deadline's"
        );
        alarm.set(Some(Instant::now()));
        assert!(
            wakes.recv_timeout(PATIENCE).is_ok(),
            "a due deadline wakes at once"
        );
    }

    fn a_shell_with_a_tray_goes_on_without_a_window() {
        assert!(goes_on(true, WindowState::Absent, true));
        assert!(goes_on(true, WindowState::Open, true));
    }

    /// A shell goes on without a window only while it has a tray or has not attached yet; a
    /// trayless shell whose window is gone ends, so it does not hold the service's one desktop slot
    /// with nothing to show (commit 14c3174b).
    #[test]
    fn a_shell_without_a_tray_ends_when_its_window_is_gone_once_it_has_attached() {
        assert!(!goes_on(false, WindowState::Absent, true));
        assert!(goes_on(false, WindowState::Open, true));
        assert!(goes_on(false, WindowState::Replacing, true));

        a_shell_with_a_tray_goes_on_without_a_window();
        a_shell_that_has_not_attached_yet_goes_on_without_a_window_or_a_tray();
    }

    fn a_shell_that_has_not_attached_yet_goes_on_without_a_window_or_a_tray() {
        assert!(goes_on(false, WindowState::Absent, false));
    }

    /// A computer the test describes.
    struct Place {
        display: bool,
        webview: bool,
        tray_host: bool,
    }

    impl Place {
        const FULL: Place = Place {
            display: true,
            webview: true,
            tray_host: true,
        };
    }

    impl Probe for Place {
        fn display(&self) -> Result<(), WindowError> {
            if self.display {
                Ok(())
            } else {
                Err(WindowError::NoDisplay {
                    detail: "no display".to_owned(),
                })
            }
        }

        fn webview(&self) -> bool {
            self.webview
        }

        fn tray_host(&self) -> bool {
            self.tray_host
        }
    }

    fn a_computer_with_everything_runs_every_launch() {
        for launch in [Launch::Person, Launch::Tray, Launch::Updating] {
            assert_eq!(preflight(launch, &Place::FULL), Ok(()));
        }
    }

    fn no_display_is_exit_code_three_whatever_else_is_missing() {
        let nothing = Place {
            display: false,
            webview: false,
            tray_host: false,
        };
        for launch in [Launch::Person, Launch::Tray, Launch::Updating] {
            let missing = preflight(launch, &nothing).unwrap_err();
            assert_eq!(missing.reason, UnavailableReason::NoDisplay);
            assert_eq!(missing.exit, EXIT_NO_DISPLAY);
        }
    }

    fn no_web_view_runtime_is_its_own_exit_code_for_every_launch() {
        let place = Place {
            webview: false,
            ..Place::FULL
        };
        for launch in [Launch::Person, Launch::Tray, Launch::Updating] {
            let missing = preflight(launch, &place).unwrap_err();
            assert_eq!(missing.reason, UnavailableReason::NoWebview);
            assert_eq!(missing.exit, EXIT_NO_WEBVIEW);
        }
        assert_ne!(EXIT_NO_WEBVIEW, EXIT_NO_DISPLAY);
        assert_ne!(EXIT_NO_WEBVIEW, EXIT_FAILURE);
    }

    /// Before it opens, the shell names what the computer is missing with its own exit code, so
    /// status and doctor can say why: no display comes first whatever else is missing, no web view
    /// runtime has its own code for every launch, and no tray host ends only a tray shell, with
    /// success (ACCEPTANCE, desktop 13; ARCHITECTURE, the unavailable reasons).
    #[test]
    fn the_shell_names_what_this_computer_is_missing() {
        let place = Place {
            tray_host: false,
            ..Place::FULL
        };
        let missing = preflight(Launch::Tray, &place).unwrap_err();
        assert_eq!(missing.reason, UnavailableReason::NoTray);
        assert_eq!(missing.exit, EXIT_NO_TRAY);
        assert_eq!(preflight(Launch::Person, &place), Ok(()));
        assert_eq!(preflight(Launch::Updating, &place), Ok(()));

        a_computer_with_everything_runs_every_launch();
        no_display_is_exit_code_three_whatever_else_is_missing();
        no_web_view_runtime_is_its_own_exit_code_for_every_launch();
    }
}
