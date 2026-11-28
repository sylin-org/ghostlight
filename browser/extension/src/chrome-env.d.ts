// SPDX-License-Identifier: Apache-2.0 OR MIT
// Shared ambient declarations for browser/extension strict TypeScript compilation.

declare global {
  var module: { exports: any };
  function require(id: string): any;
  function importScripts(...urls: string[]): void;

  var chrome: {
    runtime: Record<string, any>;
    storage: Record<string, any>;
    tabs: Record<string, any>;
    tabGroups: Record<string, any>;
    windows: Record<string, any>;
    debugger: Record<string, any>;
    downloads: Record<string, any>;
    offscreen: Record<string, any>;
    webNavigation: Record<string, any>;
    alarms: Record<string, any>;
    commands: Record<string, any>;
    action: Record<string, any>;
  };

  interface GlobalGhostlightRegistry {
  GhostlightProtocol?: any;
  GhostlightMessages?: any;
  GhostlightShared?: any;
  GhostlightState?: any;
  GhostlightConnectionLog?: any;
  GhostlightLink?: any;
  GhostlightCommandChunks?: any;
  GhostlightSessions?: any;
  GhostlightArguments?: any;
  GhostlightInventory?: any;
  GhostlightWorld?: any;
  GhostlightInput?: any;
  GhostlightTabs?: any;
  GhostlightCapture?: any;
  GhostlightPresentationQueue?: any;
  GhostlightNotice?: any;
  GhostlightBodyPreview?: any;
  GhostlightDiagnostics?: any;
  GhostlightRecording?: any;
  GhostlightGif?: any;
  GhostlightBuffers?: any;
  GhostlightEvaluate?: any;
  GhostlightPrimitives?: any;
  GhostlightPopupView?: any;
  GhostlightSetupView?: any;
  acorn?: any;
  gifenc?: any;
}

  // eslint-disable-next-line no-var
  var GhostlightProtocol: any;
  // eslint-disable-next-line no-var
  var GhostlightMessages: any;
  // eslint-disable-next-line no-var
  var GhostlightShared: any;
  // eslint-disable-next-line no-var
  var GhostlightState: any;
  // eslint-disable-next-line no-var
  var GhostlightConnectionLog: any;
  // eslint-disable-next-line no-var
  var GhostlightLink: any;
  // eslint-disable-next-line no-var
  var GhostlightCommandChunks: any;
  // eslint-disable-next-line no-var
  var GhostlightSessions: any;
  // eslint-disable-next-line no-var
  var GhostlightArguments: any;
  // eslint-disable-next-line no-var
  var GhostlightInventory: any;
  // eslint-disable-next-line no-var
  var GhostlightWorld: any;
  // eslint-disable-next-line no-var
  var GhostlightInput: any;
  // eslint-disable-next-line no-var
  var GhostlightTabs: any;
  // eslint-disable-next-line no-var
  var GhostlightCapture: any;
  // eslint-disable-next-line no-var
  var GhostlightPresentationQueue: any;
  // eslint-disable-next-line no-var
  var GhostlightNotice: any;
  // eslint-disable-next-line no-var
  var GhostlightBodyPreview: any;
  // eslint-disable-next-line no-var
  var GhostlightDiagnostics: any;
  // eslint-disable-next-line no-var
  var GhostlightRecording: any;
  // eslint-disable-next-line no-var
  var GhostlightGif: any;
  // eslint-disable-next-line no-var
  var GhostlightBuffers: any;
  // eslint-disable-next-line no-var
  var GhostlightEvaluate: any;
  // eslint-disable-next-line no-var
  var GhostlightPrimitives: any;
  // eslint-disable-next-line no-var
  var GhostlightPopupView: any;
  // eslint-disable-next-line no-var
  var GhostlightSetupView: any;
  // eslint-disable-next-line no-var
  var acorn: any;
  // eslint-disable-next-line no-var
  var gifenc: any;
}

export {};
