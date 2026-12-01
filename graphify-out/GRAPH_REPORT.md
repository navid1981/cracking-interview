# Graph Report - cracking-interview  (2026-12-01)

## Corpus Check
- 220 files · ~970,470 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 29 file(s) not represented in the graph (top: .css 14, (none) 12, .icns 1)

## Summary
- 6891 nodes · 19558 edges · 261 communities (194 shown, 67 thin omitted)
- Extraction: 97% EXTRACTED · 3% INFERRED · 0% AMBIGUOUS · INFERRED: 668 edges (avg confidence: 0.88)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `34c0dc2f`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- yarn-1.22.19.cjs
- isObjectLike
- .push
- .subscribe
- resilience/mod.rs
- identity
- isSymbol
- NoopReporter
- .call
- toInteger
- .join
- apply
- .add
- truncate
- .lang
- nextTick
- loadAsDirectory
- __webpack_require__
- pack
- main.rs
- splice
- DelayWhenSubscriber
- debounce
- .validate
- Scanner
- PrivateKey
- react
- ImportResolver
- .toString
- audio.rs
- .emit
- .match
- X9ECParameters
- .reduce
- App.tsx
- .digest
- .slice
- .unsubscribe
- .has
- Extract-Text Feature Enhancement — Investigation & Plan
- write
- wrapper
- glob
- fillInTable
- stealth_hotkey.rs
- RequestSigner
- object
- .resume
- AudioRecorder
- guardian.rs
- .init
- request
- limits.ts
- Range
- variables.ts
- BaseReporter
- throwError
- Command
- .copy
- AppHandle
- chrome/mod.rs
- SetupChecklist.tsx
- react-dom
- .forEach
- windows.rs
- selection.rs
- prompts.ts
- indexOf
- ConsoleReporter
- MergeMapSubscriber
- package.json
- SwitchMapSubscriber
- Step-by-Step Implementation Tasks
- RetryOperation
- services/promptBuilder.ts
- DesktopSwitchAction
- macos.rs
- ZipBufferIterator
- hasOwnProperty
- JSONReporter
- launcher.rs
- expand
- transcription.rs
- CrackingInterview App (Tauri + React Desktop App)
- compilerOptions
- replace
- Value
- HotkeyAction
- gemini.rs
- Live Transcription Mode (Deepgram streaming)
- AsyncAction
- main
- done
- Active Chrome Tab as Input Source — Design
- super
- AuditSubscriber
- clamp
- .resolve
- Stealth Mode & Anti-Detection Architecture
- .remove
- .createSocket
- shift
- .constructor
- .end
- run.mjs
- ExpandSubscriber
- .observe
- CountSubscriber
- obj
- CombinedStream
- PackageResolver
- .clear
- GitHubResolver
- _load_asyncToGenerator
- CheckboxPrompt
- _load_util
- mermaidFix.ts
- .connect
- Cracking Interview LLC (Legal Entity)
- macOS Build, Code Signing & Notarization Guide
- TabDropdown.tsx
- notification/index.ts
- trim
- start_window_self_healer
- active_tab.rs
- .handleSubmitEvents
- addSchema
- TapSubscriber
- build-macos.sh
- localCompile
- windows
- .read
- Hardening sweep (follow-up to variables rework)
- AI Prompt Builder ("Create with AI") — Design
- LogicalTree
- Review Focus
- NohoistResolver
- .getQuestion
- documents.rs
- cookie
- addKeyword
- .write
- parseOperator
- race
- PackageHoister
- _shared/promptBuilder.ts
- startsWith
- CrackingInterview Marketing Strategy
- TabSession
- .options
- app_config_dir
- HarWrapper
- vitest
- EverySubscriber
- Subscriber
- bundle
- build-windows.ps1
- .unshift
- Prompt Variables (replaces the Programming Language selector) — Design
- lock
- compilerOptions
- setup.rs
- IsEmptySubscriber
- ExhaustMapSubscriber
- .test
- Store
- operator
- DiagErrorBoundary
- app
- BufferSubscriber
- then
- devDependencies
- AGENTS.md
- CLAUDE.md
- dependencies
- split
- prompt-builder/index.ts
- .pop
- bcrypt_hash
- BufferTimeSubscriber
- Review Focus
- setupReadlineOptions
- serde
- repeat
- Authentication & Subscription System (Supabase + Stripe)
- screenshot.rs
- getIteratee
- BitbucketResolver
- BufferReporter
- scripts
- tauri.conf.json
- Readable
- ExpandPrompt
- SingleSubscriber
- save_session_snapshot
- ref_https
- win-proctor.rs
- session.rs
- prompt_builder.rs
- detect
- .shift
- .getLocked
- getChoice
- Review Focus
- DelayedStream
- ChromeSource
- refresh_stealth_status
- Square310x310Logo.png (Windows Store Large Tile)
- isValidScopedName
- mark
- assertHrtime
- detectEncoding
- get_setup_status
- isDuplex
- doWrite
- Square44x44Logo.png (AI Chip App Icon)
- AI Chip Icon (Square 89x89 Logo)
- get_chrome_tabs
- InternalDecoderCesu8
- InternalEncoder
- Caseless
- PrependBOMWrapper
- SBCSEncoder
- Utf16BEEncoder
- Utf16Encoder
- .toString
- restart-app.sh
- match
- create-billing-portal/index.ts
- create-billing-portal-test/index.ts
- PassThrough
- cracking-interview
- App Icon (AI Chip Logo)
- AI Chip App Icon (32x32)
- App Icon (128x128@2x) - AI Chip Icon
- App Icon (128x128) - AI Chip Design
- App Icon (AI Chip)
- StoreLogo.png (App Icon)
- OffscreenToggleAction
- requestFlush
- inlineRef
- useCustomRule
- ScanSubscriber
- rethrow
- Building & Running
- window

## God Nodes (most connected - your core abstractions)
1. `__webpack_require__()` - 216 edges
2. `split()` - 145 edges
3. `_load_asyncToGenerator()` - 143 edges
4. `indexOf()` - 141 edges
5. `replace()` - 141 edges
6. `Parser` - 135 edges
7. `apply()` - 125 edges
8. `_interopRequireDefault()` - 103 edges
9. `default()` - 85 edges
10. `App()` - 70 edges

## Surprising Connections (you probably didn't know these)
- `Task 2: Frontend list + pre-send re-check, remove activate_tab` --references--> `pickDefaultSource()`  [INFERRED]
  docs/superpowers/plans/2026-11-29-active-chrome-tab.md → src/services/inputSources.ts
- `Design` --references--> `pickDefaultSource()`  [INFERRED]
  docs/superpowers/specs/2026-11-29-active-chrome-tab-design.md → src/services/inputSources.ts
- `5. Root causes (traced to code, not inferred)` --references--> `buildPrompt()`  [INFERRED]
  docs/superpowers/plans/EXTRACT_TEXT_ENHANCEMENT_PLAN.md → src/services/prompts.ts
- `Task 3: Frontend — update check, dialog, About & Help, menu events, docs` --references--> `updateStateFromResponse()`  [INFERRED]
  docs/superpowers/plans/2026-11-30-menu-about-updates.md → src/services/updateCheck.ts
- `Task 1: Notification function — version and installer links` --references--> `isOlderVersion()`  [INFERRED]
  docs/superpowers/plans/2026-11-30-menu-about-updates.md → supabase/functions/_shared/appVersion.ts

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **macOS Build, Sign & Notarize Pipeline** — md_mac_build_sign_notarize_guide_universal_binary, md_mac_build_sign_notarize_guide_codesign_step, md_mac_build_sign_notarize_guide_dmg_creation, md_mac_build_sign_notarize_guide_notarization_submission, md_mac_build_sign_notarize_guide_stapling, cracking_interview_llc_entity [EXTRACTED 1.00]
- **Texas LLC Formation & Tax Registration Document Set** — cracking_interview_llc_entity, docs_certificate_texas_sos_filing, docs_original_document_certificate_of_formation, docs_ein_letter_irs_notice, docs_texas_sales_use_tax_permit, docs_texas_comptroller_franchise_tax_letter, docs_summary_franchise_questionnaire, docs_dun_bradstreet_duns_profile [EXTRACTED 1.00]
- **Stealth Mode / Anti-Detection Protection Layers** — docs_ai_project_guide_blur_prevention, docs_ai_project_guide_key_event_swallowing, docs_ai_project_guide_screen_capture_protection, docs_ai_project_guide_stealth_hotkey_rs, md_video_scripts_stealth_features_section, md_marketing_strategy_zoom_stealth_demo [INFERRED 0.90]

## Communities (261 total, 67 thin omitted)

### Community 0 - "yarn-1.22.19.cjs"
Cohesion: 0.00
Nodes (125): RFC-1034, RFC-1123, RFC-2152, RFC-2617, RFC-3110, RFC-3339, RFC-3501, RFC-3986 (+117 more)

### Community 1 - "isObjectLike"
Cohesion: 0.13
Nodes (26): baseGetTag(), baseIsArguments(), baseIsArrayBuffer(), baseIsDate(), baseIsMap(), baseIsRegExp(), baseIsSet(), baseIsTypedArray() (+18 more)

### Community 2 - ".push"
Cohesion: 0.06
Nodes (30): assert(), baseFilter(), collect(), colorSeverity(), makeAdvisoryTableRow(), DBCSCodec(), deepCopy(), defaults() (+22 more)

### Community 3 - ".subscribe"
Cohesion: 0.02
Nodes (87): bufferCount(), BufferCountOperator(), bufferTime(), BufferTimeOperator(), bufferToggle(), BufferToggleOperator(), bufferWhen(), BufferWhenOperator() (+79 more)

### Community 4 - "resilience/mod.rs"
Cohesion: 0.04
Nodes (48): authorize_quit(), authorize_quit_in_dir(), authorize_quit_without_app_handle(), AUTHORIZED_MARKER_TTL_SECS, AUTHORIZED_QUIT, AUTHORIZED_QUIT_FILE, clear_authorized_quit_in_dir(), default_os_config_dir() (+40 more)

### Community 5 - "identity"
Cohesion: 0.07
Nodes (33): assocIndexOf(), baseExtremum(), baseGt(), baseLt(), baseMean(), baseSortedIndex(), baseSortedUniq(), baseSum() (+25 more)

### Community 6 - "isSymbol"
Cohesion: 0.06
Nodes (51): baseGet(), baseHasIn(), baseInvoke(), baseIsEqual(), baseIsMatch(), baseIteratee(), baseMatches(), baseMatchesProperty() (+43 more)

### Community 7 - "NoopReporter"
Cohesion: 0.07
Nodes (7): Audit, getOneTimePassword(), _load_getTransitiveDevDependencies(), _load_hoistedTreeBuilder(), _load_inquirer(), NoopReporter, setUserRequestedPackageVersions()

### Community 8 - ".call"
Cohesion: 0.03
Nodes (44): Action(), AnimationFrameAction(), AnonymousSubject(), AsapAction(), AsyncScheduler(), AsyncSubject(), __asyncValues(), BehaviorSubject() (+36 more)

### Community 10 - "toInteger"
Cohesion: 0.05
Nodes (60): addSuffix(), arrayPush(), arraySample(), arraySampleSize(), arrayShuffle(), baseClamp(), baseFill(), baseFlatten() (+52 more)

### Community 11 - ".join"
Cohesion: 0.05
Nodes (55): BaseFetcher, chmodShim(), coerceCreatePackageName(), dirname(), doDraw(), exists(), filterOverridenGitignores(), findProjectRoot() (+47 more)

### Community 12 - "apply"
Cohesion: 0.03
Nodes (83): after(), AnimationFrameScheduler(), apply(), applyOptions(), applyStyle(), AsapScheduler(), baseDelay(), before() (+75 more)

### Community 13 - ".add"
Cohesion: 0.04
Nodes (37): bindCallback(), bindNodeCallback(), defer(), dispatch(), dispatchError(), dispatchWindowClose(), dispatchWindowCreation(), dispatchWindowTimeSpanOnly() (+29 more)

### Community 14 - "truncate"
Cohesion: 0.07
Nodes (42): arrayEach(), arrayIncludes(), asciiToArray(), baseFindIndex(), baseIndexOf(), baseIsNaN(), baseRepeat(), baseToString() (+34 more)

### Community 15 - ".lang"
Cohesion: 0.07
Nodes (25): add(), Config, explodeGistFragment(), explodeHostedGitFragment(), explodeScopeTeam(), extractWorkspaces(), fetch(), fetchOne() (+17 more)

### Community 16 - "nextTick"
Cohesion: 0.08
Nodes (24): addChunk(), chunkInvalid(), clearBuffer(), CorkedRequest(), destroy(), Duplex(), emitErrorNT(), emitReadable() (+16 more)

### Community 17 - "loadAsDirectory"
Cohesion: 0.11
Nodes (24): dir(), dirSync(), file(), fileSync(), _generateTmpName(), isEBADF(), isENOENT(), isExpectedError() (+16 more)

### Community 18 - "__webpack_require__"
Cohesion: 0.03
Nodes (139): default(), hasWrapper(), hostedGitFragmentToGitUrl(), Import, _interopRequireDefault(), _interopRequireWildcard(), isPathConfigOption(), _load_access() (+131 more)

### Community 19 - "pack"
Cohesion: 0.07
Nodes (48): A(), car25519(), core_hsalsa20(), core_salsa20(), crypto_box(), crypto_box_beforenm(), crypto_box_keypair(), crypto_box_open() (+40 more)

### Community 20 - "main.rs"
Cohesion: 0.04
Nodes (28): AdminStatus, AI_IMAGE_TOTAL_BYTES, apply_macos_dock_hiding(), DEFAULT_AUDIO_TOGGLE_HOTKEY, DEFAULT_CAPTURE_SELECTION_HOTKEY, DEFAULT_MOVE_DOWN_HOTKEY, DEFAULT_MOVE_LEFT_HOTKEY, DEFAULT_MOVE_RIGHT_HOTKEY (+20 more)

### Community 21 - "splice"
Cohesion: 0.13
Nodes (18): checkObj(), checkProp(), addError(), checkType(), coerce(), debug(), factory(), getShallowProperty() (+10 more)

### Community 22 - "DelayWhenSubscriber"
Cohesion: 0.26
Nodes (4): delayWhen(), DelayWhenOperator(), DelayWhenSubscriber(), SubscriptionDelayObservable()

### Community 23 - "debounce"
Cohesion: 0.18
Nodes (13): debounce(), debounced(), flush(), invokeFunc(), leadingEdge(), remainingWait(), shouldInvoke(), timerExpired() (+5 more)

### Community 24 - ".validate"
Cohesion: 0.07
Nodes (27): afterRequest(), any(), beforeRequest(), browser(), cache(), checkPropertyChange(), contains(), creator() (+19 more)

### Community 25 - "Scanner"
Cohesion: 0.07
Nodes (9): ErrorHandler(), getQualifiedElementName(), hexValue(), JSXParser(), MultiError(), octalValue(), Scanner(), tokenize() (+1 more)

### Community 26 - "PrivateKey"
Cohesion: 0.10
Nodes (40): bigintToMpBuf(), buffer(), bufferSplit(), calculateDSAPublic(), calculateED25519Public(), calculateX25519Public(), ecNormalize(), elementToBuf() (+32 more)

### Community 27 - "react"
Cohesion: 0.04
Nodes (69): react, AuthScreenProps, AuthView, ForgotPasswordForm(), ForgotPasswordFormProps, HotkeyKeys(), Props, Props (+61 more)

### Community 28 - "ImportResolver"
Cohesion: 0.10
Nodes (12): bytesToUuid(), FileResolver, ImportResolver, LinkResolver, _load_gistResolver(), _load_gistResolver2(), _load_hostedGitResolver2(), _load_logicalDependencyTree() (+4 more)

### Community 29 - ".toString"
Cohesion: 0.06
Nodes (34): base64Text(), curveFpEncodePointHex(), decodePax(), dnssecTimestamp(), findPEMHeader(), findSSHHeader(), fromBuffer(), getAlg() (+26 more)

### Community 30 - "audio.rs"
Cohesion: 0.18
Nodes (8): compile_helper_from_source(), ensure_executable(), find_helper_binary(), MAX_RECORDING_SECONDS, prewarm_audio_recorder(), prewarm_helper(), warm_audio_capture(), WarmAudioState

### Community 31 - ".emit"
Cohesion: 0.07
Nodes (22): afterTransform(), afterWrite(), Auth(), callFinal(), done(), emit(), EventReporter, finishMaybe() (+14 more)

### Community 32 - ".match"
Cohesion: 0.10
Nodes (22): algToKeyType(), asciiWords(), braceExpand(), date(), date_time(), extractDescription(), finalCleanUpCode(), findDNSSECHeader() (+14 more)

### Community 33 - "X9ECParameters"
Cohesion: 0.09
Nodes (35): BigInteger(), curveFpDecodePointHex(), curveFpFromBigInteger(), ECCurveFp(), ECFieldElementFp(), ECKey(), ECPointFp(), ECPublic() (+27 more)

### Community 34 - ".reduce"
Cohesion: 0.04
Nodes (59): Barrett(), barrettConvert(), barrettMulTo(), barrettSqrTo(), bnAdd(), bnAnd(), bnAndNot(), bnBitLength() (+51 more)

### Community 35 - "App.tsx"
Cohesion: 0.04
Nodes (90): App.tsx Helpers & Main-Screen Components Implementation Plan, Global Constraints, Review Focus, Task 1: Pure helpers, types and provably dead state, Task 2: Header and source bar, Task 3: Listening strip and main content pieces, Task 4: Settings modal shell, audio-prompt warning, docs, @tauri-apps/api (+82 more)

### Community 36 - ".digest"
Cohesion: 0.11
Nodes (14): calculateMac(), calculatePayloadHash(), checkData(), createIntegrity(), fromData(), Hash(), hmac(), hmacSha1() (+6 more)

### Community 37 - ".slice"
Cohesion: 0.04
Nodes (31): bufferFrom(), BufferList(), buildStyle(), _classCallCheck(), constructJavascriptRegExp(), constructYamlTimestamp(), copyFromBuffer(), copyFromBufferString() (+23 more)

### Community 38 - ".unsubscribe"
Cohesion: 0.07
Nodes (13): DelayMessage(), DelaySubscriber(), FindValueSubscriber(), getPromiseCtor(), InnerSubscriber(), ObserveOnMessage(), ObserveOnSubscriber(), OnErrorResumeNextSubscriber() (+5 more)

### Community 39 - ".has"
Cohesion: 0.09
Nodes (19): baseAt(), bin(), buildRcArgs(), cleanDependencies(), extractCwdArg(), f(), for(), generateDisclaimer() (+11 more)

### Community 40 - "Extract-Text Feature Enhancement — Investigation & Plan"
Cohesion: 0.06
Nodes (31): 10. Implementation status (2026-10-10), 11. Implementation phases (final, 2026-10-10), 12. Monaco without `window.monaco`, and other project files (2026-10-21), 13. Cross-origin frames via the debugger (2026-10-22), 1. Background, 2. Current implementation (as of this writing), 3. Test methodology, 4.1 Criteria Corp (ondemandassessment.com) — Question 1/10, multiple-choice text (+23 more)

### Community 41 - "write"
Cohesion: 0.16
Nodes (27): dateToInt64(), getCertType(), signAsync(), toBuffer(), write(), writeBitString(), writeECDSACurve(), writePkcs1() (+19 more)

### Community 42 - "wrapper"
Cohesion: 0.05
Nodes (48): ary(), bnGCD(), chain(), composeArgs(), composeArgsRight(), countHolders(), createBind(), createCtor() (+40 more)

### Community 43 - "glob"
Cohesion: 0.08
Nodes (14): childrenIgnored(), finish(), glob(), done(), globSync(), ignoreMap(), inflight(), isIgnored() (+6 more)

### Community 44 - "fillInTable"
Cohesion: 0.12
Nodes (15): addColSpanCells(), addRowSpanCells(), allBlank(), cellsConflict(), ColSpanCell(), conflictExists(), fillInTable(), findDimension() (+7 more)

### Community 45 - "stealth_hotkey.rs"
Cohesion: 0.06
Nodes (38): bring_to_front_without_focus(), CFMachPortCreateRunLoopSource(), CFRelease(), CFRunLoopAddSource(), CFRunLoopGetCurrent(), CFRunLoopRun(), CFRunLoopStop(), CGEventGetFlags() (+30 more)

### Community 46 - "RequestSigner"
Cohesion: 0.10
Nodes (12): authorization(), encodeRfc3986(), generateBase(), hmacsign(), OAuth(), Querystring(), RequestSigner(), rfc1123() (+4 more)

### Community 47 - "object"
Cohesion: 0.11
Nodes (12): addRSAMissing(), assertCompatible(), Certificate(), countZeros(), DiffieHellman(), ECPrivate(), Fingerprint(), InvalidAlgorithmError() (+4 more)

### Community 48 - ".resume"
Cohesion: 0.17
Nodes (15): __asyncDelegator(), verb(), __asyncGenerator(), fulfill(), reject(), resume(), settle(), step() (+7 more)

### Community 49 - "AudioRecorder"
Cohesion: 0.07
Nodes (11): AppKit, AVFoundation, CoreGraphics, CoreMedia, Foundation, ScreenCaptureKit, AudioRecorder, AudioRecorderApp (+3 more)

### Community 50 - "guardian.rs"
Cohesion: 0.08
Nodes (26): GuardianPolicy, handle_early_cli_and_bootstrap(), HEALTHY_LIFETIME, InstanceLock, MAX_AAC_PROBES, MAX_FAST_DEATHS, RespawnDecision, ExitCleanly (+18 more)

### Community 51 - ".init"
Cohesion: 0.08
Nodes (20): check(), checkOne(), flatten(), getUpdateCommand(), getUpdateInstaller(), info(), Install, isReadStream() (+12 more)

### Community 52 - "request"
Cohesion: 0.09
Nodes (11): Phase 2 — Custom DOM walker replaces `innerText` (ship alongside Phase 1, same code path), filterForNonReserved(), filterOutReservedFunctions(), init(), Multipart(), paramsHaveRequestBody(), Redirect(), request() (+3 more)

### Community 53 - "limits.ts"
Cohesion: 0.12
Nodes (28): AIRequest, corsHeaders, processRequest(), UserSubscription, corsHeaders, corsHeaders, corsHeaders, ALL_DOMAINS (+20 more)

### Community 54 - "Range"
Cohesion: 0.07
Nodes (27): cmp(), Comparator(), compare(), compareIdentifiers(), compareLoose(), DistinctUntilChangedSubscriber(), distinctUntilKeyChanged(), gt() (+19 more)

### Community 55 - "variables.ts"
Cohesion: 0.06
Nodes (87): Global Constraints, Task 1: `variables.ts` (pure data rules) + tests, Task 3: Switch prompt building to variables; remove the language selector, Task 4: Share variables with the desktop worker; docs, Built-in Variables (LANGUAGE, INTERVIEW_LANGUAGE) Implementation Plan, Global Constraints, Review Focus, Task 1: Variables model (+79 more)

### Community 57 - "throwError"
Cohesion: 0.18
Nodes (31): captureSegment(), charFromCodepoint(), _class(), composeNode(), escapedHexLen(), fromDecimalCode(), fromHexCode(), generateError() (+23 more)

### Community 58 - "Command"
Cohesion: 0.11
Nodes (5): Command(), humanReadableArgName(), Option(), outputHelpIfNecessary(), pad()

### Community 59 - ".copy"
Cohesion: 0.13
Nodes (13): addDraft6MetaSchema(), addMetaSchema(), Ajv(), chooseGetId(), copyBuffer(), encode(), encodePax(), formats() (+5 more)

### Community 60 - "AppHandle"
Cohesion: 0.17
Nodes (24): default_hotkeys(), get_default_hotkeys(), get_hotkeys(), hotkeys_config_path(), HotkeysConfig, HotkeysState, load_hotkeys_from_disk(), normalize_hotkey() (+16 more)

### Community 61 - "chrome/mod.rs"
Cohesion: 0.08
Nodes (42): activate_tab(), capture_screenshot(), capture_screenshot_http(), capture_screenshot_ws(), capture_thumbnail(), capture_thumbnail_http(), capture_thumbnail_inner(), capture_thumbnail_ws() (+34 more)

### Community 62 - "SetupChecklist.tsx"
Cohesion: 0.10
Nodes (21): AboutDialog(), Props, base, Props, render(), AboutHelpSection(), Props, AppSettingsTab() (+13 more)

### Community 63 - "react-dom"
Cohesion: 0.08
Nodes (20): Global Constraints, Review Focus, Task 1: Limit 5 and summary helpers, Task 2: Draft rules, ValueDropdown, rebuilt Variables screen, Task 3: One vocabulary, summary rows, docs, Variables Screen Rework Implementation Plan, react-dom, audio (+12 more)

### Community 64 - ".forEach"
Cohesion: 0.08
Nodes (27): abort(), _capitalize(), chownrSync(), cleanLockfile(), cleanDepFromLockfile(), cliWidth(), compileList(), compileMap() (+19 more)

### Community 65 - "windows.rs"
Cohesion: 0.09
Nodes (37): CloseDesktop(), CloseHandle(), CreateProcessW(), CTRL_CLOSE_EVENT, DESKTOP_CREATEWINDOW, DESKTOP_READOBJECTS, DESKTOP_SWITCHDESKTOP, DF_ALLOWOTHERACCOUNTHOOK (+29 more)

### Community 66 - "selection.rs"
Cohesion: 0.05
Nodes (52): AXUIElementCopyAttributeValue(), AXUIElementCreateSystemWide(), build_text_search_condition(), capture(), capture_failure_reason(), capture_selected_text(), capture_via_clipboard(), cf_string() (+44 more)

### Community 67 - "prompts.ts"
Cohesion: 0.06
Nodes (58): Exam / Quiz Prompt Implementation Plan, Global Constraints, Review Focus, Task 1: ExamQuiz template, migration, docs, Task 4: UI — New Prompt dialog and builder dialog, Prompt Variables Implementation Plan, Review Focus, Task 2: Variables screen, button, summary line (additive; old language dropdown stays until Task 3) (+50 more)

### Community 68 - "indexOf"
Cohesion: 0.04
Nodes (38): BaseRegistry, blankObjectUndefined(), canonicalizeHeaders(), canonicalizeResource(), checkForGypIfNeeded(), constructYamlBinary(), dotdir(), encoderForArrayFormat() (+30 more)

### Community 69 - "ConsoleReporter"
Cohesion: 0.16
Nodes (3): ConsoleReporter, toIndex(), _load_treeHelper()

### Community 70 - "MergeMapSubscriber"
Cohesion: 0.27
Nodes (3): mergeMap(), MergeMapOperator(), MergeMapSubscriber()

### Community 71 - "package.json"
Cohesion: 0.06
Nodes (32): Approaches considered, Design, Exam / Quiz Prompt (replaces Code Review) — Design, Goals, Intent, Left to the builder, Non-goals / anti-goals, author (+24 more)

### Community 72 - "SwitchMapSubscriber"
Cohesion: 0.22
Nodes (3): switchMap(), SwitchMapOperator(), SwitchMapSubscriber()

### Community 73 - "Step-by-Step Implementation Tasks"
Cohesion: 0.08
Nodes (24): Anti-Kiosk & Process Resilience Implementation Plan (Enhanced Synthesis), Current Codebase Baseline (Verified), Global Constraints & Threat-Model Honesty, OS Kernel Reality & Gated Strategy, Proposed File Structure, Scenario-to-Defense Matrix, Step-by-Step Implementation Tasks, Synthesis: What Was Adopted from the Other Two Plans (+16 more)

### Community 75 - "services/promptBuilder.ts"
Cohesion: 0.06
Nodes (57): Global Constraints, FormValue, friendlyError(), PromptBuilderDialog(), PromptBuilderDialogProps, buildAnswers(), checkNewPrompt(), costNotice() (+49 more)

### Community 76 - "DesktopSwitchAction"
Cohesion: 0.15
Nodes (10): res_enabled(), DesktopSwitchAction, NoOp, ReturnToDefault, SpawnWorker, StandByForDefault, DesktopSwitchState, ResilienceConfig (+2 more)

### Community 77 - "macos.rs"
Cohesion: 0.07
Nodes (33): apply_nonactivating_panel(), CAN_JOIN_ALL_SPACES, compute_kiosk_collection_behavior(), FULL_SCREEN_AUXILIARY, FULL_SCREEN_PRIMARY, get_or_register_nonactivating_panel_class(), IGNORES_CYCLE, install_guardian_signal_guard() (+25 more)

### Community 78 - "ZipBufferIterator"
Cohesion: 0.12
Nodes (4): StaticArrayIterator(), StaticIterator(), ZipBufferIterator(), ZipSubscriber()

### Community 79 - "hasOwnProperty"
Cohesion: 0.07
Nodes (20): big5(), chownr(), contentType(), eucNextChar(), __exportStar(), extract(), FormData(), gb_18030() (+12 more)

### Community 81 - "launcher.rs"
Cohesion: 0.13
Nodes (19): BrowserCmd, CDP_CHROME_PID, CDP_PORT, detect_user_chrome_port(), get_cdp_port(), get_cdp_status(), get_ws_browser_handle(), is_cdp_accessible() (+11 more)

### Community 82 - "expand"
Cohesion: 0.11
Nodes (16): balance(), balanced(), embrace(), expand(), extglob(), globstar(), loadNodeModules(), maybeMatch() (+8 more)

### Community 83 - "transcription.rs"
Cohesion: 0.10
Nodes (17): capture_audio_to_channel(), DeepgramAlternative, DeepgramChannel, DeepgramResponse, DEFAULT_RECORDER_TIMEOUT_SECS, each_session_has_its_own_stop_flag(), finish_clears_active_only_for_the_current_session(), only_the_current_session_counts_as_current() (+9 more)

### Community 84 - "CrackingInterview App (Tauri + React Desktop App)"
Cohesion: 0.12
Nodes (18): AI Provider Routing (Gemini/Claude/GPT/Grok via OpenRouter), Notification / Announcement System, Centralized LLM Model Definitions (_shared/models.ts), Chrome DevTools Protocol (CDP) Integration, CrackingInterview App (Tauri + React Desktop App), Document Placeholders System ({NAME} substitution), documents.rs (PDF/DOCX/DOC/TXT extraction), OpenRouter Integration (+10 more)

### Community 85 - "compilerOptions"
Cohesion: 0.11
Nodes (18): compilerOptions, allowImportingTsExtensions, isolatedModules, jsx, lib, module, moduleResolution, noEmit (+10 more)

### Community 86 - "replace"
Cohesion: 0.06
Nodes (32): cleanup(), cleanUpCode(), createCompounder(), customDecodeURIComponent(), deburr(), envReplace(), escapeJsonPtr(), fixCmdWinSlashes() (+24 more)

### Community 88 - "Value"
Cohesion: 0.13
Nodes (17): AIProxyResponse, AIProxyUsage, dump_prompt(), extract_tab_text(), fetch_models(), load_images_for_ai(), prompt_builder_request(), query_ai() (+9 more)

### Community 89 - "HotkeyAction"
Cohesion: 0.13
Nodes (13): HotkeyAction, AudioToggle, CaptureSelection, MoveDown, MoveLeft, MoveRight, MoveUp, QuitApp (+5 more)

### Community 90 - "gemini.rs"
Cohesion: 0.21
Nodes (12): error_message(), extract_text(), generate_content_url(), generation_config(), is_overloaded_message(), is_quota_message(), no_response_reason(), parse_retry_after_seconds() (+4 more)

### Community 91 - "Live Transcription Mode (Deepgram streaming)"
Cohesion: 0.14
Nodes (15): AIResponseDisplay.tsx Component, App.tsx (Main UI Orchestration), Legacy Audio Recording Flow (record to MP3 to Gemini), deepgram-key Edge Function (temporary JWT), Deepgram Real-time Transcription Architecture, LiveTranscript.tsx Component, Live Transcription Mode (Deepgram streaming), main.rs (Tauri Commands / IPC / Hotkeys) (+7 more)

### Community 93 - "main"
Cohesion: 0.21
Nodes (14): apply_macos_fullscreen_overlay(), apply_macos_screen_capture_protection(), apply_windows_stealth(), main(), reapply_stealth_after_show(), remove_windows_stealth(), restore_macos_screen_capture_visibility(), save_stealth_preference() (+6 more)

### Community 94 - "done"
Cohesion: 0.13
Nodes (8): ConfirmPrompt, IconvLiteEncoderStream(), mask(), PasswordPrompt, done(), onError(), takeUntil(), TakeUntilOperator()

### Community 95 - "Active Chrome Tab as Input Source — Design"
Cohesion: 0.25
Nodes (7): Active Chrome Tab as Input Source — Design, Approaches considered, Design, Goals, Intent, Left to the builder, Non-goals / anti-goals

### Community 96 - "super"
Cohesion: 0.13
Nodes (12): action_for_id(), build_menu(), GUIDE_URL, handle_menu_event(), MenuAction, About, CheckUpdates, ContactSupport (+4 more)

### Community 98 - "clamp"
Cohesion: 0.12
Nodes (16): barrettReduce(), bnpAddTo(), bnpBitwiseTo(), bnpDMultiply(), bnpFromRadix(), bnpFromString(), bnpLShiftTo(), bnpMultiplyLowerTo() (+8 more)

### Community 99 - ".resolve"
Cohesion: 0.04
Nodes (50): __awaiter(), fulfilled(), rejected(), step(), BaseResolver, bytes(), checkStream(), constructJavascriptFunction() (+42 more)

### Community 100 - "Stealth Mode & Anti-Detection Architecture"
Cohesion: 0.17
Nodes (15): App Settings Tab (Transparency, Theme, Stealth Toggle), Permanent Blur Prevention (Always Active), Global Hotkeys System, OS-Level Key Event Swallowing (CGEventTap / WH_KEYBOARD_LL), Screen Capture & System Protection (hide from Zoom/Teams/Dock/Taskbar), stealth_hotkey.rs Module, Stealth Mode & Anti-Detection Architecture, Annual Cost Breakdown (+7 more)

### Community 101 - ".remove"
Cohesion: 0.07
Nodes (9): BufferWhenSubscriber(), DebounceOperator(), DebounceSubscriber(), DebounceTimeSubscriber(), dispatchNext(), DoublyLinkedList(), SwitchFirstSubscriber(), ThrottleTimeSubscriber() (+1 more)

### Community 102 - ".createSocket"
Cohesion: 0.22
Nodes (7): ForeverAgent(), getConnectionName(), httpOverHttp(), httpOverHttps(), httpsOverHttp(), httpsOverHttps(), TunnelingAgent()

### Community 103 - "shift"
Cohesion: 0.09
Nodes (9): BufferToggleSubscriber(), getStateLength(), MergeScanSubscriber(), normalizePattern(), onErrorResumeNextStatic(), ReplayEvent(), ReplaySubject(), shift() (+1 more)

### Community 104 - ".constructor"
Cohesion: 0.06
Nodes (33): addMapEntry(), addSetEntry(), arrayReduce(), arrayToPromise(), baseToPairs(), baseWrapperValue(), BitSet, cartesianProduct() (+25 more)

### Community 105 - ".end"
Cohesion: 0.21
Nodes (3): _load_spinnerProgress(), slice(), Spinner

### Community 106 - "run.mjs"
Cohesion: 0.18
Nodes (11): check(), CHROME_CANDIDATES, connect(), countOf(), extract(), FIXTURES, here, launchChrome() (+3 more)

### Community 108 - ".observe"
Cohesion: 0.21
Nodes (3): DeMaterializeSubscriber(), InputPrompt, Notification()

### Community 110 - "obj"
Cohesion: 0.25
Nodes (7): clone(), ctor(), DestroyableTransform(), obj(), pluck(), plucker(), pluckv()

### Community 112 - "PackageResolver"
Cohesion: 0.05
Nodes (21): find(), every(), ImportPackageRequest, ImportPackageResolver, _load_index(), _load_normalizePattern(), _load_packageReference(), _load_parsePackagePath() (+13 more)

### Community 113 - ".clear"
Cohesion: 0.16
Nodes (5): GroupBySubscriber(), GroupDurationSubscriber(), GroupedObservable(), InnerRefCountSubscription(), memoizeCapped()

### Community 115 - "_load_asyncToGenerator"
Cohesion: 0.08
Nodes (15): CopyFetcher, fetchBundle(), Git, GitLabResolver, HashStream, HostedGitResolver, _load_asyncToGenerator(), _load_crypto() (+7 more)

### Community 118 - "mermaidFix.ts"
Cohesion: 0.07
Nodes (31): Global Constraints, Mermaid Diagram Auto-Fix Implementation Plan, Review Focus, Task 1: `mermaidFix.ts` + Vitest setup, Task 2: Wire into `MermaidDiagram`, fallback UI, docs, Approaches considered, Design, Goals (+23 more)

### Community 119 - ".connect"
Cohesion: 0.15
Nodes (9): ConnectableObservable(), createConnectionSSL(), createSecureSocket(), defaultOptions(), mergeOptions(), refCount(), RefCountOperator(), RefCountSubscriber() (+1 more)

### Community 120 - "Cracking Interview LLC (Legal Entity)"
Cohesion: 0.27
Nodes (12): Cracking Interview LLC (Legal Entity), Texas Secretary of State Certificate of Filing, D-U-N-S Profile (Dun & Bradstreet), IRS Notice CP575G (EIN Assignment), Certificate of Formation - Limited Liability Company, Franchise Tax Accountability Questionnaire Summary, Texas Comptroller Franchise Tax Account Letter, Texas Sales and Use Tax Permit (+4 more)

### Community 121 - "macOS Build, Code Signing & Notarization Guide"
Cohesion: 0.21
Nodes (11): Build Configuration (tauri.conf.json, .taurignore), macOS Code Signing & Notarization (Section), DMG Creation with Drag-to-Applications Layout, Notarization Submission (notarytool), macOS Build, Code Signing & Notarization Guide, Stapling Notarization Ticket, Universal Binary Build (ARM + Intel), Quick Reference - Build/Sign/Notarize Commands (+3 more)

### Community 122 - "TabDropdown.tsx"
Cohesion: 0.16
Nodes (18): Approaches considered, Goals, Left to the builder, Non-goals, Variables Screen Rework — Design, AudioSource, ChromeTab, decodeHtmlEntities() (+10 more)

### Community 123 - "notification/index.ts"
Cohesion: 0.23
Nodes (11): ANNOUNCEMENTS, corsHeaders, getMatchingAnnouncement(), NotificationRequest, DOWNLOAD_PAGE_URL, downloadUrlFor(), isOlderVersion(), LATEST_APP_VERSION (+3 more)

### Community 124 - "trim"
Cohesion: 0.12
Nodes (25): debug(), flow(), hyphenReplace(), isQuoted(), isX(), normalizePerson(), NumberPrompt, parseComparator() (+17 more)

### Community 125 - "start_window_self_healer"
Cohesion: 0.29
Nodes (6): apply_experimental_process_dacl_hardening(), build_window_diag_snapshot(), install_window_protect_subclass(), protected_window_proc(), start_window_self_healer(), IsWindowVisible()

### Community 126 - "active_tab.rs"
Cohesion: 0.13
Nodes (21): ActiveTab, collect_returns_once_each_window_has_visible_tab(), collect_stops_at_deadline(), collect_visibility(), collect_waits_for_all_when_window_has_no_visible_tab(), get_active_tabs(), ids(), last_known_closed_falls_back_to_first_tab() (+13 more)

### Community 127 - ".handleSubmitEvents"
Cohesion: 0.17
Nodes (5): edit(), editAsync(), EditorPrompt, ExternalEditor(), flatMap()

### Community 128 - "addSchema"
Cohesion: 0.10
Nodes (27): addInitialSchemas(), addSchema(), checkUnique(), defaultMeta(), escapeFragment(), escapeJsonPointer(), escapeQuotes(), getFullPath() (+19 more)

### Community 130 - "build-macos.sh"
Cohesion: 0.25
Nodes (9): audio_recorder.swift (ScreenCaptureKit helper), audio.rs (System Audio Recording), transcription.rs Module, Audio Helper Architecture (Swift + ScreenCaptureKit via XPC), Code Signing the .app Bundle (Hardened Runtime), fail(), ok(), build-macos.sh script (+1 more)

### Community 131 - "localCompile"
Cohesion: 0.23
Nodes (14): compile(), addLocalRef(), localCompile(), removeLocalRef(), replaceLocalRef(), resolvedRef(), resolveRef(), useDefault() (+6 more)

### Community 132 - "windows"
Cohesion: 0.29
Nodes (7): windows, installerIcon, installMode, certificateThumbprint, digestAlgorithm, nsis, timestampUrl

### Community 133 - ".read"
Cohesion: 0.18
Nodes (5): nReadingNextTick(), [preformatSymbol](), ShellStringUnquoted, skipWhitespace(), Win32Context

### Community 134 - "Hardening sweep (follow-up to variables rework)"
Cohesion: 0.33
Nodes (5): Hardening sweep (follow-up to variables rework), Task 1 — Names and values (rules), Task 2 — Storage safety, overwrite protection, dead code, Task 3 — UI, Task 4 — Worker guard and tests, docs

### Community 135 - "AI Prompt Builder ("Create with AI") — Design"
Cohesion: 0.14
Nodes (13): AI Prompt Builder ("Create with AI") — Design, Docs, Flow, Goals, Intent, Left to the builder, Limits table, Non-goals / anti-goals (+5 more)

### Community 136 - "LogicalTree"
Cohesion: 0.18
Nodes (8): P, addChild(), atAddr(), lockTree(), LogicalTree, makeNode(), promiseMap(), reqAddr()

### Community 137 - "Review Focus"
Cohesion: 0.12
Nodes (15): AI Prompt Builder Implementation Plan, API contract (edge function `POST /functions/v1/prompt-builder`, JSON; Bearer auth), Global Constraints, Review Focus, Task 2: Rust — proxy request and direct Gemini commands, Task 3: Frontend service — types, validation, reducer, transports, Task 5: Docs, Global Constraints (+7 more)

### Community 139 - ".getQuestion"
Cohesion: 0.22
Nodes (4): binarySearch(), IteratedChar(), mbcs(), Prompt

### Community 140 - "documents.rs"
Cohesion: 0.30
Nodes (11): DocumentPlaceholder, documents_config_path(), extract_doc(), extract_docx(), extract_pdf(), extract_text_from_bytes(), extract_text_from_ooxml(), extract_txt() (+3 more)

### Community 141 - "cookie"
Cohesion: 0.08
Nodes (14): canonicalDomain(), cookie(), defaultPath(), domainMatch(), formatDate(), fromJSON(), getCookieContext(), jsonParse() (+6 more)

### Community 142 - "addKeyword"
Cohesion: 0.29
Nodes (7): identifier, addKeyword(), _addRule(), checkDataType(), checkDataTypes(), customRuleCode(), toHash()

### Community 143 - ".write"
Cohesion: 0.08
Nodes (20): base64End(), BottomBar, clean(), clearLine(), clearNthLine(), down(), height(), inferLicense() (+12 more)

### Community 144 - "parseOperator"
Cohesion: 0.33
Nodes (10): hasMore(), makeBinaryOpParser(), next(), parseAtom(), parseLicense(), parseLicenseRef(), parseOperator(), parseParenthesizedExpression() (+2 more)

### Community 145 - "race"
Cohesion: 0.29
Nodes (3): race(), RaceOperator(), RaceSubscriber()

### Community 147 - "_shared/promptBuilder.ts"
Cohesion: 0.14
Nodes (21): Task 1: Server — session table, pure helpers, edge function, Answer, BUILDER_CAPABILITIES_VERSION, BuilderMessage, BuilderResult, buildMessages(), checkSessionForCall(), clip() (+13 more)

### Community 148 - "startsWith"
Cohesion: 0.06
Nodes (18): ExoticResolver, extractConflictVariants(), isCommitHooksDisabled(), isOffline(), _load_normalizeUrl(), _load_npmResolver(), _load_requestCaptureHar(), _load_url() (+10 more)

### Community 149 - "CrackingInterview Marketing Strategy"
Cohesion: 0.25
Nodes (7): Website crackinginterview.org, Competitive Landscape (Interview Coder, LockedIn AI, etc.), Hacker News Show HN Strategy, CrackingInterview Marketing Strategy, Reddit Marketing Strategy (revised), Target Audience (job-seeking SWEs), Google Search Console Sitemap Submission

### Community 150 - "TabSession"
Cohesion: 0.22
Nodes (3): TabSession, Http, Ws

### Community 151 - ".options"
Cohesion: 0.06
Nodes (39): blockHeader(), chooseScalarStyle(), compileStyleMap(), constructor(), detectType(), dropEndingNewline(), dump(), encodeHex() (+31 more)

### Community 152 - "app_config_dir"
Cohesion: 0.33
Nodes (5): app_config_dir(), delete_document_placeholder(), get_document_placeholders(), load_stealth_preference(), save_document_placeholder()

### Community 153 - "HarWrapper"
Cohesion: 0.33
Nodes (4): appendPostData(), buildHarHeaders(), HarWrapper(), toMs()

### Community 154 - "vitest"
Cohesion: 0.12
Nodes (16): vitest, Props, render(), UpdateDialog(), ChatMessage, KEEP_RECENT_MESSAGES, MAX_HISTORY_TOKENS, SUMMARY_CHAR_LIMIT (+8 more)

### Community 156 - "Subscriber"
Cohesion: 0.17
Nodes (4): dispatchNotification(), SampleTimeSubscriber(), Subscriber(), WithLatestFromSubscriber()

### Community 157 - "bundle"
Cohesion: 0.20
Nodes (10): bundle, active, icon, longDescription, macOS, resources, shortDescription, targets (+2 more)

### Community 158 - "build-windows.ps1"
Cohesion: 0.25
Nodes (3): CodeSignTool CLI, SSL.com eSigner Cloud Code Signing, eSigner TOTP Secret for Automated Signing

### Community 160 - ".unshift"
Cohesion: 0.24
Nodes (6): buildGraph(), collapse(), CommentHandler(), constructYamlFloat(), constructYamlInteger(), deriveBFS()

### Community 161 - "Prompt Variables (replaces the Programming Language selector) — Design"
Cohesion: 0.29
Nodes (6): Approaches considered (storage + worker sync), Goals, Intent, Left to the builder, Non-goals / anti-goals, Prompt Variables (replaces the Programming Language selector) — Design

### Community 162 - "lock"
Cohesion: 0.17
Nodes (16): acquireLock(), canonicalPath(), checkSync(), compromisedLock(), createTimeout(), getLockFile(), isLockStale(), lock() (+8 more)

### Community 163 - "compilerOptions"
Cohesion: 0.25
Nodes (7): compilerOptions, allowSyntheticDefaultImports, composite, module, moduleResolution, skipLibCheck, include

### Community 164 - "setup.rs"
Cohesion: 0.29
Nodes (8): CGPreflightScreenCaptureAccess(), CGRequestScreenCaptureAccess(), chrome_installed(), platform(), request_screen_recording(), screen_recording_granted(), SetupStatus, status()

### Community 166 - "ExhaustMapSubscriber"
Cohesion: 0.22
Nodes (3): ExhauseMapOperator(), exhaustMap(), ExhaustMapSubscriber()

### Community 167 - ".test"
Cohesion: 0.05
Nodes (45): at(), brackets(), createDebug(), declare(), detectSeparator(), disable(), enable(), enabled() (+37 more)

### Community 169 - "operator"
Cohesion: 0.22
Nodes (10): baseToNumber(), createMathOperation(), createRelationalOperation(), documentRef(), expectIdstring(), Identifier(), idstring(), licenseRef() (+2 more)

### Community 171 - "app"
Cohesion: 0.40
Nodes (5): app, security, windows, withGlobalTauri, csp

### Community 173 - "then"
Cohesion: 0.14
Nodes (16): then(), cmdShim(), cmdShimIfExists(), compileAsync(), _compileAsync(), loadMissingSchema(), loadMetaSchemaOf(), concatMap() (+8 more)

### Community 174 - "devDependencies"
Cohesion: 0.20
Nodes (10): devDependencies, jsdom, @tauri-apps/cli, @types/react, @types/react-dom, @types/react-syntax-highlighter, typescript, vite (+2 more)

### Community 177 - "dependencies"
Cohesion: 0.25
Nodes (8): dependencies, mermaid, react, react-dom, react-syntax-highlighter, @supabase/supabase-js, @tauri-apps/api, @tauri-apps/plugin-shell

### Community 178 - "split"
Cohesion: 0.09
Nodes (32): braceRegex(), braces(), emptyBraces(), es6Regex(), esc(), escape(), escapeBraces(), escapeCommas() (+24 more)

### Community 179 - "prompt-builder/index.ts"
Cohesion: 0.24
Nodes (16): callModel(), checkQuota(), corsHeaders, ErrorCode, fail(), handleGenerate(), handleQuestions(), isUuid() (+8 more)

### Community 180 - ".pop"
Cohesion: 0.06
Nodes (19): combineLatest(), CombineLatestOperator(), CombineLatestSubscriber(), cookieCompare(), CookieJar(), endWith(), forkJoin(), ForkJoinSubscriber() (+11 more)

### Community 181 - "bcrypt_hash"
Cohesion: 0.48
Nodes (3): bcrypt_hash(), bcrypt_pbkdf(), stream2word()

### Community 182 - "BufferTimeSubscriber"
Cohesion: 0.40
Nodes (4): BufferTimeSubscriber(), dispatchBufferClose(), dispatchBufferCreation(), dispatchBufferTimeSpanOnly()

### Community 183 - "Review Focus"
Cohesion: 0.29
Nodes (6): Active Chrome Tab Input Source Implementation Plan, Global Constraints, Review Focus, Task 1: Rust active-tab detection + command, Task 2: Frontend list + pre-send re-check, remove activate_tab, Task 3: Manual verification + docs

### Community 185 - "serde"
Cohesion: 0.52
Nodes (4): AIConfig, query_with_images(), query_with_text(), validate_config()

### Community 186 - "repeat"
Cohesion: 0.29
Nodes (3): Cell(), repeat(), sumPlusOne()

### Community 187 - "Authentication & Subscription System (Supabase + Stripe)"
Cohesion: 0.33
Nodes (5): Auth Flow (Sign-in required every launch), Authentication & Subscription System (Supabase + Stripe), Supabase Database Schema (users, api_usage, audio_usage), Stripe Webhook Events Handling, Subscription Tiers (Free / Free+BYO / Pro)

### Community 189 - "getIteratee"
Cohesion: 0.03
Nodes (148): allocUnsafe(), arrayAggregator(), arrayEachRight(), arrayFilter(), arrayLikeKeys(), arrayMap(), arrayReduceRight(), arraySome() (+140 more)

### Community 192 - "scripts"
Cohesion: 0.22
Nodes (9): scripts, build, dev, preview, tauri, tauri:build, tauri:dev, test (+1 more)

### Community 193 - "tauri.conf.json"
Cohesion: 0.22
Nodes (8): build, beforeBuildCommand, beforeDevCommand, devUrl, frontendDist, productName, $schema, version

### Community 194 - "Readable"
Cohesion: 0.17
Nodes (4): prependListener(), Readable(), ReadableState(), StringDecoder()

### Community 195 - "ExpandPrompt"
Cohesion: 0.15
Nodes (8): ExpandPrompt, findIndex(), isNaN(), isNumber(), Paginator, randomatic(), uniq(), where()

### Community 199 - "ref_https"
Cohesion: 0.21
Nodes (8): corsHeaders, corsHeaders, bufferToHex(), timingSafeEqual(), verifyStripeSignature(), bufferToHex(), timingSafeEqual(), verifyStripeSignature()

### Community 200 - "win-proctor.rs"
Cohesion: 0.08
Nodes (37): move_window_by(), resize_window(), toggle_window_offscreen_win32(), init_windows_hook(), CloseDesktop(), CloseHandle(), CreateDesktopW(), DF_ALLOWOTHERACCOUNTHOOK (+29 more)

### Community 201 - "session.rs"
Cohesion: 0.10
Nodes (42): apply_restored_window_rect(), BuiltinPromptOverride, clamp_rect_to_monitors(), CustomPromptEntry, load_prompt_state(), load_snapshot_if_restore_mode(), MAX_PROMPT_STATE_BYTES, MAX_RESPONSE_MARKDOWN_BYTES (+34 more)

### Community 202 - "prompt_builder.rs"
Cohesion: 0.17
Nodes (4): error_text_for_status(), error_text_for_status_plain_message_for_non_json(), parse_request_body(), PROMPT_BUILDER_TIMEOUT_SECS

### Community 203 - "detect"
Cohesion: 0.25
Nodes (8): detect(), detectAll(), detectFile(), detectFileAll(), detectFileAllSync(), detectFileSync(), sample(), SampleOperator()

### Community 205 - ".getLocked"
Cohesion: 0.18
Nodes (6): explodeHashedUrl(), GistResolver, GitResolver, _load_gitResolver(), _load_version(), TarballResolver

### Community 206 - "getChoice"
Cohesion: 0.31
Nodes (4): getCheckbox(), getChoice(), RawListPrompt, renderChoices()

### Community 207 - "Review Focus"
Cohesion: 0.29
Nodes (6): App Menu, About & Help, Update Check Implementation Plan, Global Constraints, Review Focus, Task 1: Notification function — version and installer links, Task 2: macOS menu, Task 3: Frontend — update check, dialog, About & Help, menu events, docs

### Community 209 - "ChromeSource"
Cohesion: 0.67
Nodes (3): ChromeSource, AppChrome, UserChrome

### Community 210 - "refresh_stealth_status"
Cohesion: 1.00
Nodes (3): get_stealth_status(), refresh_stealth_status(), StealthStatus

### Community 211 - "Square310x310Logo.png (Windows Store Large Tile)"
Cohesion: 0.67
Nodes (4): cracking-interview (Tauri App), AI Chip Icon Design, Blue-to-Magenta Gradient Styling, Square310x310Logo.png (Windows Store Large Tile)

### Community 212 - "isValidScopedName"
Cohesion: 1.00
Nodes (3): isValidName(), isValidPackageName(), isValidScopedName()

### Community 214 - "assertHrtime"
Cohesion: 0.33
Nodes (7): assertHrtime(), hrtimeAccum(), hrtimeAdd(), hrtimeDiff(), hrtimeMicrosec(), hrtimeMillisec(), hrtimeNanosec()

### Community 217 - "isDuplex"
Cohesion: 0.67
Nodes (4): isDuplex(), isReadable(), isStream(), isWritable()

### Community 218 - "doWrite"
Cohesion: 0.50
Nodes (3): decodeChunk(), doWrite(), writeOrBuffer()

### Community 219 - "Square44x44Logo.png (AI Chip App Icon)"
Cohesion: 0.67
Nodes (3): AI Chip Icon Motif, Blue-Purple-Magenta Gradient Palette, Square44x44Logo.png (AI Chip App Icon)

### Community 220 - "AI Chip Icon (Square 89x89 Logo)"
Cohesion: 0.67
Nodes (3): AI Chip Icon (Square 89x89 Logo), Blue-Purple-Magenta Gradient Color Scheme, Windows Store Tile Asset (89x89)

### Community 233 - ".toString"
Cohesion: 0.40
Nodes (4): addColons(), base64Strip(), FingerprintFormatError(), sshBase64Format()

### Community 236 - "match"
Cohesion: 0.33
Nodes (5): diff(), DoublyLinkedNode(), LruCache(), match(), micromatch()

### Community 260 - "OffscreenToggleAction"
Cohesion: 0.40
Nodes (5): compute_offscreen_toggle(), OffscreenToggleAction, HideAt, RestoreTo, record_onscreen_position_if_valid()

### Community 261 - "requestFlush"
Cohesion: 0.50
Nodes (4): asap(), rawAsap(), RawTask(), requestFlush()

### Community 262 - "inlineRef"
Cohesion: 0.50
Nodes (4): checkNoRef(), countKeys(), inlineRef(), resolve()

### Community 264 - "useCustomRule"
Cohesion: 1.00
Nodes (3): useCustomRule(), errorsText(), validateSchema()

### Community 266 - "rethrow"
Cohesion: 0.67
Nodes (4): maybeCallback(), rethrow(), debugCallback(), missingCallback()

### Community 267 - "Building & Running"
Cohesion: 0.33
Nodes (5): Building & Running, macOS (`mac-proctor.swift`), Proctor & Kiosk Attack Simulators (`tools/proctor-sim`), Verification Matrix (Before vs. After Implementation), Windows (`win-proctor.rs`)

### Community 272 - "window"
Cohesion: 0.50
Nodes (3): window(), WindowOperator(), windowWhen()

## Knowledge Gaps
- **485 isolated node(s):** `YarnResolver`, `RFC-5234`, `RFC-3110`, `RFC-3986`, `RFC-5280` (+480 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 1422 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **67 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `show()` connect `Step-by-Step Implementation Tasks` to `yarn-1.22.19.cjs`, `App.tsx`, `CheckboxPrompt`, `.write`?**
  _High betweenness centrality (0.073) - this node is a cross-community bridge._
- **What connects `YarnResolver`, `RFC-5234`, `RFC-3110` to the rest of the system?**
  _485 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `yarn-1.22.19.cjs` be split into smaller, more focused modules?**
  _Cohesion score 0.004539198879687085 - nodes in this community are weakly interconnected._
- **Why does `Task 3: Listening strip and main content pieces` connect `App.tsx` to `Step-by-Step Implementation Tasks`, `SetupChecklist.tsx`, `package.json`?**
  _High betweenness centrality (0.073) - this node is a cross-community bridge._
- **Should `isObjectLike` be split into smaller, more focused modules?**
  _Cohesion score 0.12615384615384614 - nodes in this community are weakly interconnected._
- **Why does `Task 4: UI — New Prompt dialog and builder dialog` connect `prompts.ts` to `Review Focus`, `Command`, `services/promptBuilder.ts`, `variables.ts`?**
  _High betweenness centrality (0.034) - this node is a cross-community bridge._
- **Should `.push` be split into smaller, more focused modules?**
  _Cohesion score 0.057662337662337665 - nodes in this community are weakly interconnected._