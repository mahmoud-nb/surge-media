# Changelog

All notable changes to SurgeMedia — the `@surge-media/core` npm package and the
`ghcr.io/mahmoud-nb/surge-media` Docker images — are documented in this file. Versions follow
[Semantic Versioning](https://semver.org); entries are generated from
[Conventional Commits](https://www.conventionalcommits.org) by `pnpm release`.

## [0.6.1](https://github.com/mahmoud-nb/surge-media/compare/v0.6.0...v0.6.1) (2027-01-02)

### Bug Fixes

* **core:** Encrypt migrations like the server and reconnect to MySQL 8 after a restart ([#159](https://github.com/mahmoud-nb/surge-media/issues/159)) ([ca694e0](https://github.com/mahmoud-nb/surge-media/commit/ca694e09321fcecc525395e59da50ff3416e36bb))

## [0.6.0](https://github.com/mahmoud-nb/surge-media/compare/v0.5.0...v0.6.0) (2027-01-01)

### Features

* **core:** Add a way to change accounts with single sign-on ([#143](https://github.com/mahmoud-nb/surge-media/issues/143)) ([f63abb8](https://github.com/mahmoud-nb/surge-media/commit/f63abb8b1b4f5990c8862b261a06e6ee71c57490))
* **core:** Add single sign-on with OpenID Connect, server part ([#140](https://github.com/mahmoud-nb/surge-media/issues/140)) ([468841d](https://github.com/mahmoud-nb/surge-media/commit/468841daa8e5f1c4f648f4f06a059059817a0367))
* **core:** Add the single sign-on recovery commands and the documentation ([#142](https://github.com/mahmoud-nb/surge-media/issues/142)) ([f292358](https://github.com/mahmoud-nb/surge-media/commit/f2923583cdbb74e0fbbb26802000ae38c18f444f)), references [#140](https://github.com/mahmoud-nb/surge-media/issues/140) [#141](https://github.com/mahmoud-nb/surge-media/issues/141) [#140](https://github.com/mahmoud-nb/surge-media/issues/140)
* **core:** Add the single sign-on screens ([#141](https://github.com/mahmoud-nb/surge-media/issues/141)) ([1dc8b74](https://github.com/mahmoud-nb/surge-media/commit/1dc8b74434d66976d76bb8784ccc207f5cb9ba13)), references [#140](https://github.com/mahmoud-nb/surge-media/issues/140)
* **core:** Trust the 2027 license signing key ([#156](https://github.com/mahmoud-nb/surge-media/issues/156)) ([9becbf7](https://github.com/mahmoud-nb/surge-media/commit/9becbf75cf0991e526f4e25352815d3aea11c580))

### Bug Fixes

* **core:** Exit with code 1 when a confirmation gets no answer ([#155](https://github.com/mahmoud-nb/surge-media/issues/155)) ([a44c062](https://github.com/mahmoud-nb/surge-media/commit/a44c062283ec0cdb50f81a2a3f9cc738ce8e4970))
* **core:** Show the version in the footer and silence an i18n warning ([#138](https://github.com/mahmoud-nb/surge-media/issues/138)) ([b301e82](https://github.com/mahmoud-nb/surge-media/commit/b301e82d13ebbcc1eae9a1fb31946b575f338172))

### Build and Distribution

* **deps:** bump node from `8307900` to `fc3d17e` ([#145](https://github.com/mahmoud-nb/surge-media/issues/145)) ([fe6bc11](https://github.com/mahmoud-nb/surge-media/commit/fe6bc117f641d693752dd1cd1790f4ba0f9f42d7))
* **deps:** bump the minor-updates group across 1 directory with 4 updates ([#151](https://github.com/mahmoud-nb/surge-media/issues/151)) ([ac3d20d](https://github.com/mahmoud-nb/surge-media/commit/ac3d20d23893719b46419a501140f34e79b39354))
* **deps:** bump the minor-updates group across 3 directories with 6 updates ([#147](https://github.com/mahmoud-nb/surge-media/issues/147)) ([6bc2b49](https://github.com/mahmoud-nb/surge-media/commit/6bc2b49c7ba0bb22d4a4bdeff8a4f484dbb8ecd3))
* **deps:** bump the patch-updates group across 1 directory with 11 updates ([#149](https://github.com/mahmoud-nb/surge-media/issues/149)) ([ad8ca0a](https://github.com/mahmoud-nb/surge-media/commit/ad8ca0a49ba805e8b2f130f82296d22a8621e0f9))

## [0.5.0](https://github.com/mahmoud-nb/surge-media/compare/v0.4.0...v0.5.0) (2026-12-23)

### Features

* **api:** Limit delegated tokens to a folder and add browsing stores ([#132](https://github.com/mahmoud-nb/surge-media/issues/132)) ([dd43a83](https://github.com/mahmoud-nb/surge-media/commit/dd43a83fb69a7fe36ba86be2ca860ebc554ae333))
* **core:** Convert audio files to AAC and accept seven more formats ([#128](https://github.com/mahmoud-nb/surge-media/issues/128)) ([d3b7903](https://github.com/mahmoud-nb/surge-media/commit/d3b79031ab0ae7d0e4f7da2458e3f9dab4678f11))
* **core:** Filter the most served media by type ([#123](https://github.com/mahmoud-nb/surge-media/issues/123)) ([9c69b55](https://github.com/mahmoud-nb/surge-media/commit/9c69b5523d2ae29f2948e6f38d1a8358e6d43ece))
* **core:** Send OpenTelemetry traces of requests, videos and webhooks ([#125](https://github.com/mahmoud-nb/surge-media/issues/125)) ([8e07396](https://github.com/mahmoud-nb/surge-media/commit/8e0739650c41602016b8bd03e5f08b2b06d28f1b)), references [#124](https://github.com/mahmoud-nb/surge-media/issues/124)
* **core:** Show audio conversion in the administration and the CLI ([#130](https://github.com/mahmoud-nb/surge-media/issues/130)) ([ff08e42](https://github.com/mahmoud-nb/surge-media/commit/ff08e429bb2f8654a641e60c7a88a96f322e0b13)), references [#128](https://github.com/mahmoud-nb/surge-media/issues/128) [#128](https://github.com/mahmoud-nb/surge-media/issues/128)
* **core:** Warn administrators of operations problems by e-mail and webhook ([#127](https://github.com/mahmoud-nb/surge-media/issues/127)) ([2845803](https://github.com/mahmoud-nb/surge-media/commit/28458031636020e2353afef09340ab2b11195192)), references [#124](https://github.com/mahmoud-nb/surge-media/issues/124) [#125](https://github.com/mahmoud-nb/surge-media/issues/125)
* **core:** Write server logs as JSON, in French or English ([#124](https://github.com/mahmoud-nb/surge-media/issues/124)) ([7e6be0a](https://github.com/mahmoud-nb/surge-media/commit/7e6be0aa95da32f65c888045df3f7f8dd52181a1))
* **vue:** Follow audio conversion in SmAudio and document it ([#131](https://github.com/mahmoud-nb/surge-media/issues/131)) ([97610ad](https://github.com/mahmoud-nb/surge-media/commit/97610ad398610bf5f69d170abb150b0d8463a7a8)), references [#128](https://github.com/mahmoud-nb/surge-media/issues/128) [#130](https://github.com/mahmoud-nb/surge-media/issues/130) [#128](https://github.com/mahmoud-nb/surge-media/issues/128)

### Bug Fixes

* **core:** Accept simultaneous writes on MariaDB 11.6.2 and later ([#129](https://github.com/mahmoud-nb/surge-media/issues/129)) ([ec07973](https://github.com/mahmoud-nb/surge-media/commit/ec079730f4b6ddc2cc5c3eb018e44188156d5f7a))
* **core:** Make simulated demo statistics realistic for videos ([#122](https://github.com/mahmoud-nb/surge-media/issues/122)) ([09a33d2](https://github.com/mahmoud-nb/surge-media/commit/09a33d2552ffaaa58a518fab15d5b88c0e7269cc))

## [0.4.0](https://github.com/mahmoud-nb/surge-media/compare/v0.3.0...v0.4.0) (2026-12-22)

### Features

* Add component signal for views and playbacks (AN-3) ([#116](https://github.com/mahmoud-nb/surge-media/issues/116)) ([5dd6581](https://github.com/mahmoud-nb/surge-media/commit/5dd65817dfc847fef86d5391fcb006fed54b36d4)), references [#113](https://github.com/mahmoud-nb/surge-media/issues/113) [#115](https://github.com/mahmoud-nb/surge-media/issues/115) [#114](https://github.com/mahmoud-nb/surge-media/issues/114)
* Add statistics export, countries, monthly report and demo history (AN-4) ([#117](https://github.com/mahmoud-nb/surge-media/issues/117)) ([f1e6c95](https://github.com/mahmoud-nb/surge-media/commit/f1e6c95a49a83e27b16aecb0e4c92366117c5dec)), references [#113](https://github.com/mahmoud-nb/surge-media/issues/113) [#115](https://github.com/mahmoud-nb/surge-media/issues/115) [#116](https://github.com/mahmoud-nb/surge-media/issues/116)
* **core:** Add API usage statistics and Prometheus metrics (AN-2) ([#115](https://github.com/mahmoud-nb/surge-media/issues/115)) ([0093abd](https://github.com/mahmoud-nb/surge-media/commit/0093abdfb2805bf0a76814773cd6a71a54d8202f)), references [#113](https://github.com/mahmoud-nb/surge-media/issues/113)
* **core:** Add delivery statistics (AN-1) ([#113](https://github.com/mahmoud-nb/surge-media/issues/113)) ([ead30da](https://github.com/mahmoud-nb/surge-media/commit/ead30dafe8312fb41b419fff6376cbec9d39d912))

### Bug Fixes

* **core:** Answer 404 instead of hanging when a stored file is missing ([#118](https://github.com/mahmoud-nb/surge-media/issues/118)) ([995dde4](https://github.com/mahmoud-nb/surge-media/commit/995dde4d764576331493adc19c5bec8753d0fd4c))
* **core:** Harden limits and sensitive actions, speed up media ranking ([#119](https://github.com/mahmoud-nb/surge-media/issues/119)) ([6ceba2b](https://github.com/mahmoud-nb/surge-media/commit/6ceba2b72c96e9dfd9df58c967ab5d488e65ca5d))
* **core:** Keep the admin dashboard within narrow screens ([#114](https://github.com/mahmoud-nb/surge-media/issues/114)) ([51aeca4](https://github.com/mahmoud-nb/surge-media/commit/51aeca4a47765e4ab07a6c0c6ba36ced8dcf4f3c))

### Build and Distribution

* **deps:** bump the minor-updates group across 1 directory with 7 updates ([#110](https://github.com/mahmoud-nb/surge-media/issues/110)) ([a280e68](https://github.com/mahmoud-nb/surge-media/commit/a280e6848d0d75107310b31e5207514f8941a796))

## [0.3.0](https://github.com/mahmoud-nb/surge-media/compare/v0.2.0...v0.3.0) (2026-12-21)

### Features

* **client:** Add loading placeholders to components and integrations (IN-3) ([#101](https://github.com/mahmoud-nb/surge-media/issues/101)) ([7cf9af5](https://github.com/mahmoud-nb/surge-media/commit/7cf9af5fa3fb2e5db0c395d2ee3538eb8108be48)), references [#100](https://github.com/mahmoud-nb/surge-media/issues/100)
* **client:** Add webhook verification and document webhooks (WH-3) ([#105](https://github.com/mahmoud-nb/surge-media/issues/105)) ([9ffc7fc](https://github.com/mahmoud-nb/surge-media/commit/9ffc7fc6b5df355a4f767f237e84fb26f527b216)), references [#103](https://github.com/mahmoud-nb/surge-media/issues/103) [#104](https://github.com/mahmoud-nb/surge-media/issues/104)
* **core:** Add signed webhooks on the server (WH-1) ([#103](https://github.com/mahmoud-nb/surge-media/issues/103)) ([b25081e](https://github.com/mahmoud-nb/surge-media/commit/b25081e8238d281d08647d347631bd82776538a3))
* **core:** Add the webhooks admin UI (WH-2) ([#104](https://github.com/mahmoud-nb/surge-media/issues/104)) ([652e20b](https://github.com/mahmoud-nb/surge-media/commit/652e20b0f7c88fadcbe2e4834b3bc7202432b772)), references [#103](https://github.com/mahmoud-nb/surge-media/issues/103)
* **core:** Add ThumbHash and color loading placeholders (IN-2) ([#100](https://github.com/mahmoud-nb/surge-media/issues/100)) ([b3833fe](https://github.com/mahmoud-nb/surge-media/commit/b3833fe94c17987a78493d23baf989d46fddce3c))

### Bug Fixes

* **core:** Keep demo visitor media out of the v1 lists (DM8) ([4bcce10](https://github.com/mahmoud-nb/surge-media/commit/4bcce10862a49a66223f1cf289a8727c72d903ec))

### Build and Distribution

* **deps:** bump the minor-updates group across 1 directory with 8 updates ([#91](https://github.com/mahmoud-nb/surge-media/issues/91)) ([e89f2d1](https://github.com/mahmoud-nb/surge-media/commit/e89f2d1e2a99324a049e71f3f137475b590caaeb))
* **deps:** bump the minor-updates group across 4 directories with 3 updates ([04f2b4b](https://github.com/mahmoud-nb/surge-media/commit/04f2b4bb3594b8772f2ff2f0dfc31047a7859e6c))
* **deps:** bump the patch-updates group across 1 directory with 7 updates ([#90](https://github.com/mahmoud-nb/surge-media/issues/90)) ([91978f9](https://github.com/mahmoud-nb/surge-media/commit/91978f9555614b33390236432e770fb277bf5a10))
* **deps:** bump the patch-updates group across 1 directory with 8 updates ([1b36862](https://github.com/mahmoud-nb/surge-media/commit/1b3686251faf8478fadd67c3438559557c18efee))
* **deps:** bump the patch-updates group across 5 directories with 9 updates ([#107](https://github.com/mahmoud-nb/surge-media/issues/107)) ([6df2225](https://github.com/mahmoud-nb/surge-media/commit/6df2225f38e2e36b247960d954a42af2aba77c09))

## [0.2.0](https://github.com/mahmoud-nb/surge-media/compare/v0.1.0...v0.2.0) (2026-12-08)

### Features

* **media:** Accept audio files as a new media kind, with synchronized transcripts ([#77](https://github.com/mahmoud-nb/surge-media/issues/77)) ([1bbf8c1](https://github.com/mahmoud-nb/surge-media/commit/1bbf8c1ec492cdb2dcc58646287cda9816ea2d2d))
* **video:** Stream videos with adaptive HLS and signed segments ([#67](https://github.com/mahmoud-nb/surge-media/issues/67)) ([d9c2e14](https://github.com/mahmoud-nb/surge-media/commit/d9c2e14cd3df3cf434996b8e2d2a0480819cd040))

### Bug Fixes

* Close the open CodeQL alerts on base URLs and CLI file reads ([#78](https://github.com/mahmoud-nb/surge-media/issues/78)) ([50c6eae](https://github.com/mahmoud-nb/surge-media/commit/50c6eae56f1ec36286b57f98cc7a6ae0c7ae78d2))

### Build and Distribution

* **deps-dev:** bump the minor-updates group across 1 directory with 3 updates ([#75](https://github.com/mahmoud-nb/surge-media/issues/75)) ([e0702f9](https://github.com/mahmoud-nb/surge-media/commit/e0702f9aa83d173b88f01d64eab5b1ac6087672e))
* **deps-dev:** bump the minor-updates group across 2 directories with 2 updates ([#82](https://github.com/mahmoud-nb/surge-media/issues/82)) ([b675080](https://github.com/mahmoud-nb/surge-media/commit/b67508006aa3ff2572e446ff81fad2432a5a1033))
* **deps:** bump the minor-updates group across 1 directory with 8 updates ([#61](https://github.com/mahmoud-nb/surge-media/issues/61)) ([f7159a9](https://github.com/mahmoud-nb/surge-media/commit/f7159a9f580bfa208f00c68b9f7d9cb93b03bf1f))
* **deps:** bump the minor-updates group across 2 directories with 7 updates ([#46](https://github.com/mahmoud-nb/surge-media/issues/46)) ([afee539](https://github.com/mahmoud-nb/surge-media/commit/afee5392d30017de127cb0001e278be400d64ff3))
* **deps:** bump the patch-updates group across 1 directory with 4 updates ([#54](https://github.com/mahmoud-nb/surge-media/issues/54)) ([4bb9bdf](https://github.com/mahmoud-nb/surge-media/commit/4bb9bdf4681f31dd0a1738d4dc05a01abd01f3f6))
* **deps:** bump the patch-updates group across 4 directories with 4 updates ([#81](https://github.com/mahmoud-nb/surge-media/issues/81)) ([7d43544](https://github.com/mahmoud-nb/surge-media/commit/7d43544eb15b3cf4d0e24e2720bd29c290497d3d))
* **deps:** bump the patch-updates group across 6 directories with 5 updates ([#63](https://github.com/mahmoud-nb/surge-media/issues/63)) ([9bd1ead](https://github.com/mahmoud-nb/surge-media/commit/9bd1ead9781adce25c06d9a1aa7b6e235bfc4fc2))
* **deps:** Update Nuxt to 4.7.0 and the minor group of [#73](https://github.com/mahmoud-nb/surge-media/issues/73), with a single copy of Vue ([#74](https://github.com/mahmoud-nb/surge-media/issues/74)) ([5c982df](https://github.com/mahmoud-nb/surge-media/commit/5c982df85fc591a7932ee2314194c668604c4131)), closes [#68](https://github.com/mahmoud-nb/surge-media/issues/68), references [#63](https://github.com/mahmoud-nb/surge-media/issues/63)
* **docker:** Pin the Node.js base image by digest, kept current by Dependabot ([#79](https://github.com/mahmoud-nb/surge-media/issues/79)) ([df2a650](https://github.com/mahmoud-nb/surge-media/commit/df2a650ad8f4b7a3b7023371d7816a752a3aa72c))

## 0.1.0 (2026-11-20)

### ⚠ BREAKING CHANGES

* **core:** Move sessions to NUXT_APP_SECRET with nuxt-auth-utils 0.6 ([#42](https://github.com/mahmoud-nb/surge-media/issues/42))

### Features

* Add admin dashboard components and API ([4b7ce77](https://github.com/mahmoud-nb/surge-media/commit/4b7ce77e6f608ebd0effa54d688bae14ee17d062))
* Add API endpoints and schema for text track and poster management ([68b2c83](https://github.com/mahmoud-nb/surge-media/commit/68b2c83c3eaf0af0a0b2237e5d05b58f491b350f))
* Add audit logging module, credential management updates, and UI enhancements ([ec60bb9](https://github.com/mahmoud-nb/surge-media/commit/ec60bb9ffdb6b6f08a6113d564dfa745eccc3b66))
* Add comprehensive project management module with CRUD APIs, member handling, and admin UI ([9e6d791](https://github.com/mahmoud-nb/surge-media/commit/9e6d791e3bf1a18813643302556736fafbf68682))
* Add core components, layouts, schemas, middleware, plugins, and utilities for application foundation ([a459eab](https://github.com/mahmoud-nb/surge-media/commit/a459eab4f92012b0243f41adf1043191a4271cf4))
* Add cropping and density features to address generator (Phase C4) ([26a4e9b](https://github.com/mahmoud-nb/surge-media/commit/26a4e9b38136b3bc756dd23427d640e887d47085))
* Add database pressure monitoring and assessment system for SQLite ([b6b9968](https://github.com/mahmoud-nb/surge-media/commit/b6b99684df41b6b925b4b928dbc0991eb8e8772b))
* Add delegated token support for media access and project APIs ([6be4432](https://github.com/mahmoud-nb/surge-media/commit/6be44320b4f5a5ecfc728af3d0ffa3d13ae7c22a))
* Add email support for password links ([8de5133](https://github.com/mahmoud-nb/surge-media/commit/8de5133a7713db10cd7c1c564a8860441243eb69))
* Add folder management APIs, admin UI components, and utilities ([d1c23d2](https://github.com/mahmoud-nb/surge-media/commit/d1c23d253510edd6a798ed89f85df9f02e9dcacc))
* Add interactive API console, OpenAPI integration, and session-linked credentials ([1e290e6](https://github.com/mahmoud-nb/surge-media/commit/1e290e606cbc5790aa677edd22cc5f4172b5b854))
* Add manager role, invitation system, role-based project management, and membership normalization ([d398943](https://github.com/mahmoud-nb/surge-media/commit/d398943fb84c729897c6c12919cc16608e50b0a3))
* Add media focal point support and API for signed URLs (Phase C3) ([ddcce5a](https://github.com/mahmoud-nb/surge-media/commit/ddcce5ad7190390547430eb86abda3bd2f556678))
* Add media management module with API endpoints, admin interfaces, and core utilities ([d85d2af](https://github.com/mahmoud-nb/surge-media/commit/d85d2af7d34cb9468cba975f6386ffe658f39c80))
* Add media transformation API endpoints, UI enhancements, and HTML snippet generation (Phase C4) ([4efbe83](https://github.com/mahmoud-nb/surge-media/commit/4efbe83327f88769a9273e9f57642608bc2bd188))
* Add missing B1 files (projects, access control, migration, tests) ([a1a5b09](https://github.com/mahmoud-nb/surge-media/commit/a1a5b09bb1f81e56694c452f733a242ace50ddca))
* Add Phase D architecture proposal for video management ([4210fda](https://github.com/mahmoud-nb/surge-media/commit/4210fdae01820cf825ae838d7ab8ce9fff2ec8e4))
* Add transformation presets and policies management (Phase C2) ([760bfe7](https://github.com/mahmoud-nb/surge-media/commit/760bfe77427c741e3d57b3fdac1150fac0cc168d))
* Add utilities for video codec parsing, WebM probing, ISO BMFF parsing, and HTTP timeouts ([4726975](https://github.com/mahmoud-nb/surge-media/commit/4726975b50325200db43f69f4d0590edf491fe8e))
* **brand:** Draw the SurgeMedia logo and write the name SurgeMedia ([#27](https://github.com/mahmoud-nb/surge-media/issues/27)) ([329d6a6](https://github.com/mahmoud-nb/surge-media/commit/329d6a6461c464326e7ec592f612e27c57a64137))
* **brand:** Use the owner's inline SurgeMedia logo ([#30](https://github.com/mahmoud-nb/surge-media/issues/30)) ([327d8c8](https://github.com/mahmoud-nb/surge-media/commit/327d8c81efea4e6fbf2dad7081494fab0d3f0af2)), references [#29](https://github.com/mahmoud-nb/surge-media/issues/29)
* **cli:** Add surge-media diagnose, a support report without secrets ([2387b6f](https://github.com/mahmoud-nb/surge-media/commit/2387b6f12fa0e150fb8ab6fe3fc62b47e8bdf966))
* **cli:** Choose the port at setup and stop clearly when it is taken ([55fb80c](https://github.com/mahmoud-nb/surge-media/commit/55fb80ced3eeba35b4af5dcebc318d0c4b807976))
* **client:** Add file upload system with rules, progress tracking, and error handling ([eba46e1](https://github.com/mahmoud-nb/surge-media/commit/eba46e1bc41c286aa51db87e5c775743aa53b221))
* **core:** Add the commercial license key and Settings > License ([e05bc85](https://github.com/mahmoud-nb/surge-media/commit/e05bc8587d87995db18603e51f933d1f4a136769))
* **core:** Add two-factor authentication (TOTP) to the administration ([0bd5a9b](https://github.com/mahmoud-nb/surge-media/commit/0bd5a9b5dd159a507d0b506812ce760c00d00a81))
* **core:** Import existing media with `surge-media import` ([#37](https://github.com/mahmoud-nb/surge-media/issues/37)) ([252a3b7](https://github.com/mahmoud-nb/surge-media/commit/252a3b7b08e6f4fd253bfccb0d5284123e39b112))
* **core:** Move sessions to NUXT_APP_SECRET with nuxt-auth-utils 0.6 ([#42](https://github.com/mahmoud-nb/surge-media/issues/42)) ([146e835](https://github.com/mahmoud-nb/surge-media/commit/146e835c819269a6571a31fcd59c2b15374a0dd2))
* **core:** Set esbuild target to Node.js 24 to support BigInt literals ([29da94e](https://github.com/mahmoud-nb/surge-media/commit/29da94edac9f0c57ca1b83cc7b756248291e6447))
* **d3:** Add shared labels for video processing states ([eff1e23](https://github.com/mahmoud-nb/surge-media/commit/eff1e23a5d1d26d5be102109dcf62fbeaf5edfb1))
* **d3:** Add shared video sources helper for the sources[] contract ([4e975f4](https://github.com/mahmoud-nb/surge-media/commit/4e975f48b4cb5cb140d5675ee18aa4d56b873816))
* **d3:** Add video processing foundation (schema, migration, shared constants, settings) ([14177dd](https://github.com/mahmoud-nb/surge-media/commit/14177dd31047861cd8b7be2d6de8fe1ef17cb524))
* **d3:** Expose video processing and sources in API v1 and admin (module E) ([730edb1](https://github.com/mahmoud-nb/surge-media/commit/730edb18ec40ff5a2dc089ba78a80ed11c9d0cc6))
* **d3:** ffmpeg layer, rendition delivery and converted-format detection (phase B) ([4d1c7b9](https://github.com/mahmoud-nb/surge-media/commit/4d1c7b9759f1b000ad1ca39d82523331d23636da))
* **d3:** Video processing admin UI (module F) ([65f914a](https://github.com/mahmoud-nb/surge-media/commit/65f914a4d2ce43ac0be5f62fa73cc94bfad3fab1))
* **demo:** Add end-to-end demo mode support with reset intervals and reference snapshots ([e04bf66](https://github.com/mahmoud-nb/surge-media/commit/e04bf6694cdeede147a7e3ae28baed5e891e4df0))
* **demo:** Add legal notice, privacy and demo terms pages filled from environment variables ([38f5f24](https://github.com/mahmoud-nb/surge-media/commit/38f5f24cca632b613918de88e483b916ad345d11))
* **front:** Add @surge-media/client and @surge-media/vue with display components (phase E1) ([8eba94d](https://github.com/mahmoud-nb/surge-media/commit/8eba94dda3f50324e8df4889390d84d453ab3cd9))
* Implement client IP extraction and trusted proxy configuration ([6a70908](https://github.com/mahmoud-nb/surge-media/commit/6a709086fb940b296d98daecd7b9ddbfaf0e6c8f))
* Implement on-demand image transformation pipeline (Phase C) ([9bf1f3f](https://github.com/mahmoud-nb/surge-media/commit/9bf1f3fdbc9857334116868fa6978c6521478c18))
* Implement user management module with admin interfaces, API endpoints, and authentication features ([4739300](https://github.com/mahmoud-nb/surge-media/commit/473930017ddcebf76f7268d09c641913fb3e5019))
* Introduce API v1 with media and project management, rate-limiting, and improved access control ([50fdbef](https://github.com/mahmoud-nb/surge-media/commit/50fdbef33b31571f64e000ddf5fe2c87382650fe))
* Introduce trusted devices for sensitive actions ([48bf41a](https://github.com/mahmoud-nb/surge-media/commit/48bf41a90de49a98cb77b756b6ad04eca89931ba))
* **license:** Add the declared use of the instance and an optional registration email ([95354c2](https://github.com/mahmoud-nb/surge-media/commit/95354c2c04dae3bc990abd53b6ee017e526c01fa))
* Provide Docker support with multi-database Prisma clients and production-ready images ([6068407](https://github.com/mahmoud-nb/surge-media/commit/60684077715565fe844714499e6a2f0c278bb3c9))
* update icon of logo ([#29](https://github.com/mahmoud-nb/surge-media/issues/29)) ([9103459](https://github.com/mahmoud-nb/surge-media/commit/9103459839d95b42669009388d42565740166071))

### Bug Fixes

* **admin:** Keep translated labels on Scalar code samples from version 1.75 ([78083c3](https://github.com/mahmoud-nb/surge-media/commit/78083c354c87357afb93ee5874c1d9592888a686))
* **admin:** Make the API reference's code blocks keyboard accessible ([06f58be](https://github.com/mahmoud-nb/surge-media/commit/06f58beaef36c316ff069d94bafb0314370909f2))
* **core:** Import fixes found on real servers, databases and AWS S3 ([#38](https://github.com/mahmoud-nb/surge-media/issues/38)) ([3e4701e](https://github.com/mahmoud-nb/surge-media/commit/3e4701e86cb36f9fa968b35dcfb8ff2882707e68)), references [#37](https://github.com/mahmoud-nb/surge-media/issues/37)
* **core:** Make page routes case-sensitive ([e9fd74c](https://github.com/mahmoud-nb/surge-media/commit/e9fd74c1cdec756722ccefb1f50265a5fdd74af4))
* **core:** Use the surgeMedia icon in the administration ([18b72db](https://github.com/mahmoud-nb/surge-media/commit/18b72db157ce4b22b1fb27e97e2e9a0f9159b4ba))
* **d3:** Address module E review findings ([5d1089f](https://github.com/mahmoud-nb/surge-media/commit/5d1089fa55cd2f22599fb041f12e300f201d231a))
* **d3:** Address module F review findings ([3fbeb52](https://github.com/mahmoud-nb/surge-media/commit/3fbeb52f9ce87399c4737bfcd46f5f75805c13e9))
* **d3:** Address phase C review findings and add handoff notes ([fb27e13](https://github.com/mahmoud-nb/surge-media/commit/fb27e13862c00597955e59682ac1c8fca9ad75c1))
* **d3:** Detect HDR filters with ffmpeg 8 and later ([3e96e6c](https://github.com/mahmoud-nb/surge-media/commit/3e96e6c8cc719dd4698f92447e45c2936984d3cd))
* **delivery:** Let browsers play a video opened directly from /m/ ([b7e3f3c](https://github.com/mahmoud-nb/surge-media/commit/b7e3f3ccce2bb08c66a7173a2f8b5d3820cc783d))
* **demo:** Make the registration optional in the demo legal notice ([#22](https://github.com/mahmoud-nb/surge-media/issues/22)) ([6766932](https://github.com/mahmoud-nb/surge-media/commit/676693243ebb358524a1b48e2dedb208d26f6f7d))
* **release:** Count core commits with a single commitsPath ([#44](https://github.com/mahmoud-nb/surge-media/issues/44)) ([2483daf](https://github.com/mahmoud-nb/surge-media/commit/2483daf5e5ed129f8782554d9475e81435e5aea2))
* update logo ([#41](https://github.com/mahmoud-nb/surge-media/issues/41)) ([8b48f7b](https://github.com/mahmoud-nb/surge-media/commit/8b48f7be5968deeba0c77d9a8f50f8103fe5c9d9))

### Build and Distribution

* **deps-dev:** bump the minor-updates group across 1 directory with 6 updates ([#19](https://github.com/mahmoud-nb/surge-media/issues/19)) ([660b08b](https://github.com/mahmoud-nb/surge-media/commit/660b08bbddf697f990eb25fbc36e008dd12d01d4))
* **deps-dev:** bump the minor-updates group across 4 directories with 6 updates ([#33](https://github.com/mahmoud-nb/surge-media/issues/33)) ([9d5839f](https://github.com/mahmoud-nb/surge-media/commit/9d5839fad71d5b1dbac022d605d1a6cac6b7c4a8))
* **deps:** bump the minor-updates group across 1 directory with 10 updates ([#10](https://github.com/mahmoud-nb/surge-media/issues/10)) ([fdc86b5](https://github.com/mahmoud-nb/surge-media/commit/fdc86b50fdcc66e645f4ce4a186daac1a71a48d2))
* **deps:** bump the patch-updates group across 1 directory with 14 updates ([#12](https://github.com/mahmoud-nb/surge-media/issues/12)) ([3778bc8](https://github.com/mahmoud-nb/surge-media/commit/3778bc86afab75669630467c022526599f40e4c1))
* **deps:** bump the patch-updates group across 1 directory with 5 updates ([#17](https://github.com/mahmoud-nb/surge-media/issues/17)) ([c9c11c1](https://github.com/mahmoud-nb/surge-media/commit/c9c11c104f12417312a3d69f48f038ba5e91d26f))
* **deps:** bump the patch-updates group across 1 directory with 6 updates ([#36](https://github.com/mahmoud-nb/surge-media/issues/36)) ([da40438](https://github.com/mahmoud-nb/surge-media/commit/da40438e527899a6cde32ada5cc80ebd26c52b66))
* **deps:** Migrate the core to Nuxt 4.6 ([9fef7ab](https://github.com/mahmoud-nb/surge-media/commit/9fef7ab2b6ba0b8d50eb114e7d06d6abb7d0a7d9))
* **deps:** Update sharp, zod, Prisma, source-map-js and nodemailer for security fixes ([0240fb9](https://github.com/mahmoud-nb/surge-media/commit/0240fb9cb44a1480694bfaf5c90e6861e0aa8d33))
* **docker:** Remove the package managers from the runtime image ([c0cf030](https://github.com/mahmoud-nb/surge-media/commit/c0cf030145fd20a250fdee315ae5973b52c6b15d))
* Publish @surge-media/core on npm and GHCR with automated releases and refactor: Move the core application to apps/core ([b5e6f7f](https://github.com/mahmoud-nb/surge-media/commit/b5e6f7f4a4abe661cf593a3ea1b9ef9306dae201))
* **release:** Summarize long release notes and keep the core changelog to core commits ([08cf9b5](https://github.com/mahmoud-nb/surge-media/commit/08cf9b5937d35ef1a03f6b431021fed9aeb5c40a))
