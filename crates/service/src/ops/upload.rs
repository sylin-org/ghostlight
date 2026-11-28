//! Governed file upload and point-drop execution, including path and inline file loading.

use std::fs::File;
use std::io::Read;
use std::path::Path;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use serde::Serialize;
use serde_json::json;

use crate::chromium::{
    BrowserCommand, BrowserOutcome, PhysicalFile, PhysicalPointDrop, PhysicalViewPoint,
};
use crate::language::outcome::{FileProblem, Outcome, Refusal};
use crate::language::{InlineFile, UploadFiles};
use crate::session::WorkspaceLease;

use super::{
    action_subject, bounded, followed, observed_host, readiness, ApplicationExecutor, Effect,
    InvocationContext, ResolvedLocation, Terminal,
};

#[derive(Serialize)]
struct UploadFilesFacts<'a> {
    tab: &'a str,
    dropped: bool,
    uploaded_count: usize,
    uploaded_bytes: u64,
}

impl ApplicationExecutor {
    pub(super) fn upload_files(
        &self,
        context: &InvocationContext<'_>,
        lease: &WorkspaceLease,
        value: &UploadFiles,
    ) -> Terminal {
        let dropping = value.view.is_some();
        let (selected, target_locator, target_role, drop) = if dropping {
            let location = match self.resolve_location(
                context,
                lease,
                value.tab.as_deref(),
                None,
                value.view.as_deref(),
                value.x,
                value.y,
            ) {
                Ok(value) => value,
                Err(error) => return self.workspace_failure(context, error),
            };
            match location {
                ResolvedLocation::Point { tab, view, point } => {
                    (tab, None, None, Some((point, view.viewport)))
                }
                ResolvedLocation::Target { .. } => {
                    unreachable!("a view input resolves to a point")
                }
            }
        } else if let Some(selector) = &value.selector {
            match self.resolve_semantic(context, lease, value.tab.as_deref(), selector) {
                Ok((tab, target)) => {
                    let locator = target.locator.clone();
                    let role = target.role;
                    (tab, Some(locator), Some(role), None)
                }
                Err(terminal) => return *terminal,
            }
        } else {
            match self.resolve_target(
                context,
                lease,
                value.tab.as_deref(),
                value.target.as_deref().expect("validated target"),
            ) {
                Ok((tab, target)) => {
                    let locator = target.locator.clone();
                    let role = target.role;
                    (tab, Some(locator), Some(role), None)
                }
                Err(error) => return self.workspace_failure(context, error),
            }
        };
        let decision = self.authorize(context, context.requirements, Some(selected.url.as_str()));
        if !decision.allowed {
            return self.blocked(
                context,
                decision,
                Some(selected.physical_id),
                Effect::None,
                true,
                json!({}),
            );
        }
        let described_rebound = if dropping {
            false
        } else {
            match self.describe_targets(
                context,
                &selected,
                decision,
                vec![target_locator.clone().expect("attach has a locator")],
            ) {
                Ok((_, rebound)) => rebound,
                Err(terminal) => return *terminal,
            }
        };
        let (files, total) = if !value.paths.is_empty() {
            match load_physical_files(&value.paths) {
                Ok(value) => value,
                Err(problem) => {
                    return self.failed(
                        context,
                        decision,
                        Some(selected.physical_id),
                        Refusal::FilesUnreadable { problem },
                        json!({}),
                    )
                }
            }
        } else if !value.files.is_empty() {
            match decode_inline_files(&value.files) {
                Ok(value) => value,
                Err(problem) => {
                    return self.failed(
                        context,
                        decision,
                        Some(selected.physical_id),
                        Refusal::FilesUnreadable { problem },
                        json!({}),
                    )
                }
            }
        } else {
            let image = value
                .source_image
                .as_deref()
                .expect("validated source_image");
            match lease.take_image(image, &selected) {
                Some((mime_type, data)) => {
                    // A captured image travels as base64, and the page refuses a file whose stated size is
                    // not its byte count.
                    let decoded = crate::language::base64_decoded_len(&data);
                    (
                        vec![PhysicalFile {
                            name: "capture".into(),
                            media_type: mime_type,
                            data,
                            size: decoded,
                        }],
                        decoded,
                    )
                }
                None => {
                    return self.failed(
                        context,
                        decision,
                        Some(selected.physical_id),
                        Refusal::FilesUnreadable {
                            problem: FileProblem::StaleCapture,
                        },
                        json!({}),
                    )
                }
            }
        };
        let expected_count = files.len();
        let attached = target_locator.clone();
        let dispatch = if dropping {
            let (point, viewport) = drop.expect("validated drop geometry");
            BrowserCommand::DropImageAt(PhysicalPointDrop {
                at: PhysicalViewPoint {
                    tab_id: selected.physical_id,
                    point,
                    expected_viewport: viewport,
                },
                file: files.into_iter().next().expect("one image"),
            })
        } else {
            BrowserCommand::UploadFiles {
                tab_id: selected.physical_id,
                locator: target_locator.expect("attach has a locator"),
                files,
            }
        };
        match self.dispatch(context, dispatch) {
            Ok(BrowserOutcome::FilesUploaded {
                tab_id,
                uploaded_count,
                uploaded_bytes,
                subject,
            }) if tab_id == selected.physical_id
                && uploaded_count == expected_count
                && uploaded_bytes == total =>
            {
                if let Some(locator) = &attached {
                    self.indicate_target(context, tab_id, locator, None);
                }
                self.succeeded(
                    context,
                    decision,
                    Some(tab_id),
                    Effect::Applied,
                    readiness(selected.readiness),
                    false,
                    Outcome::FilesUploaded {
                        count: uploaded_count,
                        host: observed_host(&selected.url),
                        subject: followed(
                            action_subject(context, subject, target_role).map(|subject| {
                                // Files are only ever attached to a file input; a drop names
                                // what is under the point.
                                if dropping {
                                    subject
                                } else {
                                    subject.file_field()
                                }
                            }),
                            described_rebound,
                        ),
                    },
                    super::into_facts(UploadFilesFacts {
                        tab: selected.handle.as_str(),
                        dropped: dropping,
                        uploaded_count,
                        uploaded_bytes,
                    }),
                )
            }
            Ok(_) => self.protocol_failure(context, decision, Some(selected.physical_id)),
            Err(error) => {
                self.browser_failure(context, decision, error, Some(selected.physical_id))
            }
        }
    }
}

pub(super) fn load_physical_files(
    paths: &[String],
) -> Result<(Vec<PhysicalFile>, u64), FileProblem> {
    use crate::language::UPLOAD_AGGREGATE_BYTES as MAX_UPLOAD_BYTES;
    let mut files = Vec::with_capacity(paths.len());
    let mut total = 0_u64;
    for requested in paths {
        let path = Path::new(requested);
        let mut file = File::open(path).map_err(|_| FileProblem::Unavailable)?;
        let before = file.metadata().map_err(|_| FileProblem::Unavailable)?;
        if !before.is_file() {
            return Err(FileProblem::NotAFile);
        }
        if before.len() > MAX_UPLOAD_BYTES {
            return Err(FileProblem::FileTooLarge);
        }
        total = total
            .checked_add(before.len())
            .ok_or(FileProblem::UploadTooLarge)?;
        if total > MAX_UPLOAD_BYTES {
            return Err(FileProblem::UploadTooLarge);
        }
        let mut bytes = Vec::with_capacity(usize::try_from(before.len()).unwrap_or(0));
        (&mut file)
            .take(MAX_UPLOAD_BYTES + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| FileProblem::ReadFailed)?;
        let after = file.metadata().map_err(|_| FileProblem::Changed)?;
        let modified_changed = before
            .modified()
            .ok()
            .zip(after.modified().ok())
            .is_some_and(|(left, right)| left != right);
        if u64::try_from(bytes.len()).ok() != Some(before.len())
            || after.len() != before.len()
            || modified_changed
        {
            return Err(FileProblem::Changed);
        }
        let name = path
            .file_name()
            .and_then(|value| value.to_str())
            .filter(|value| !value.is_empty())
            .ok_or(FileProblem::InvalidName)?;
        files.push(PhysicalFile {
            name: bounded(name, crate::language::FILE_NAME_CHARS),
            media_type: media_type(path).into(),
            data: BASE64.encode(bytes),
            size: before.len(),
        });
    }
    Ok((files, total))
}

fn media_type(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "txt" => "text/plain",
        "csv" => "text/csv",
        "json" => "application/json",
        "pdf" => "application/pdf",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "html" | "htm" => "text/html",
        _ => "application/octet-stream",
    }
}

fn decode_inline_files(files: &[InlineFile]) -> Result<(Vec<PhysicalFile>, u64), FileProblem> {
    let mut decoded = Vec::with_capacity(files.len());
    let mut total = 0u64;
    for file in files {
        let bytes = BASE64
            .decode(&file.data_base64)
            .map_err(|_| FileProblem::NotBase64)?;
        total = total.saturating_add(bytes.len() as u64);
        if total > crate::language::UPLOAD_AGGREGATE_BYTES {
            return Err(FileProblem::UploadTooLarge);
        }
        decoded.push(PhysicalFile {
            name: bounded(&file.name, crate::language::FILE_NAME_CHARS),
            media_type: bounded(&file.media_type, crate::language::MEDIA_TYPE_CHARS),
            data: file.data_base64.clone(),
            size: bytes.len() as u64,
        });
    }
    Ok((decoded, total))
}
