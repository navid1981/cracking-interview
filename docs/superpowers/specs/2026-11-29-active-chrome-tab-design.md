# Active Chrome Tab as Input Source — Design

## Intent
Input Source currently lists every open Chrome tab. Users pick one, then switch tabs in Chrome,
and the app keeps using (and even re-activating) the old tab. The app should only offer the tab
the user is actually looking at, and always send content from the tab that is active *now*.

## Goals
- Input Source lists **one Chrome entry per Chrome window**: the active (visible) tab of that window.
  Displays and Audio entries are unchanged.
- Before any text extraction or screenshot is sent to AI, the app re-resolves the active tab of the
  selected tab's window. If it changed, the selection switches to the new tab ("Selected: <title>")
  and that tab is used.

## Non-goals / anti-goals
- Must **not** change what the user sees: no `activate_tab`, no focus/scroll/click in Chrome
  (see existing rule: no UI manipulation of the user's tab).
- No OS-specific code (AppleScript / UIA) for tab detection.

## Approaches considered
1. **Ask each tab for `document.visibilityState` + its `windowId` via CDP — chosen.** Cross-platform,
   read-only, uses existing CDP plumbing. Cost: one small evaluate per tab (run in parallel, short timeout).
2. OS-level reading of Chrome's tab strip — rejected: per-OS code, permission prompts, mapping back to CDP IDs.
3. Infer from CDP target ordering — rejected: ordering is not guaranteed.

## Design
**Rust (`src-tauri/src/chrome/mod.rs`, `main.rs`)**
- New `get_active_tabs()` (Tauri command `get_active_chrome_tabs`): list page targets as today, then for
  each tab in parallel (≈1.5 s timeout each) get:
  - `windowId` via `Browser.getWindowForTarget`
  - visibility via `Runtime.evaluate("document.visibilityState")`
- Per window, return the tab whose state is `visible`. `ChromeTab` gains `window_id: Option<i64>`.
- Tabs that error/time out are treated as not visible.
- Windows with no visible tab (minimized / fully occluded) are returned with `active: false` per tab
  so the frontend can apply the fallback below (or the command returns all tabs + `visible` flag and
  the frontend picks — builder's call, as long as behavior matches).

**Frontend (`src/App.tsx`)**
- `fetchTabs` and `refreshChromeTabsQuietly` use the active-tab list instead of all tabs.
- Fallback: if a window reports no visible tab, keep the last known active tab for that `windowId`
  (remembered in a ref) instead of dropping the window.
- If the selected Chrome tab is no longer the active tab of its window, replace the selection with
  the window's current active tab (update in place, "Selected: <title>" message). If its window is
  gone, fall back to `pickDefaultSource` as today.
- `solveWithAI`: replace the current "refresh URL/title" block with an active-tab re-check
  (same timeout behavior; on failure fall back to the cached selection).
- The pre-send re-check only probes tabs in the **selected tab's window** (command takes an optional
  `window_id` filter) to keep Solve latency low (expected ~30–100 ms; worst case capped by timeout).
- Remove both `invoke('activate_tab', …)` calls before screenshot/extraction (≈ lines 1963, 2020).
  They exist to bring the tab to front for screenshots; with the active-tab design the tab is already visible.
- If the chosen tab is not visible (window minimized/occluded, fallback case) and a screenshot is needed,
  show an error asking the user to bring the Chrome window back — never restore/activate it for them.

**Docs**
- Update `docs/AI_PROJECT_GUIDE.md` Input Source section to describe the active-tab-per-window list
  and the pre-send re-check.

## Left to the builder
- Exact parallelism/timeout values; whether the visible-tab selection lives in Rust or the frontend.
- Thumbnail handling stays as-is (only re-capture when a tab is new or navigated).
- Tests: unit-test the per-window selection + fallback logic where it lives.
