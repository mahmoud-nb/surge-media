# Changelog

All notable changes to the SurgeMedia front-end libraries — `@surge-media/client` and `@surge-media/vue`,
released together with the same version — are documented in this file. Versions follow
[Semantic Versioning](https://semver.org); entries are generated from
[Conventional Commits](https://www.conventionalcommits.org) by `pnpm release:libs`.

## [0.5.0](https://github.com/mahmoud-nb/surge-media/compare/libs-v0.4.1...libs-v0.5.0) (2026-12-23)

### Features

* **api:** Limit delegated tokens to a folder and add browsing stores ([#132](https://github.com/mahmoud-nb/surge-media/issues/132)) ([dd43a83](https://github.com/mahmoud-nb/surge-media/commit/dd43a83fb69a7fe36ba86be2ca860ebc554ae333))
* **core:** Convert audio files to AAC and accept seven more formats ([#128](https://github.com/mahmoud-nb/surge-media/issues/128)) ([d3b7903](https://github.com/mahmoud-nb/surge-media/commit/d3b79031ab0ae7d0e4f7da2458e3f9dab4678f11))
* **core:** Warn administrators of operations problems by e-mail and webhook ([#127](https://github.com/mahmoud-nb/surge-media/issues/127)) ([2845803](https://github.com/mahmoud-nb/surge-media/commit/28458031636020e2353afef09340ab2b11195192)), references [#124](https://github.com/mahmoud-nb/surge-media/issues/124) [#125](https://github.com/mahmoud-nb/surge-media/issues/125)
* **vue:** Add a media browser with folders, filters and selection ([#134](https://github.com/mahmoud-nb/surge-media/issues/134)) ([d799ab8](https://github.com/mahmoud-nb/surge-media/commit/d799ab8ef602c0605809d35ced9f1207d13d8297)), references [#132](https://github.com/mahmoud-nb/surge-media/issues/132)
* **vue:** Add a media gallery and a full-screen lightbox ([#133](https://github.com/mahmoud-nb/surge-media/issues/133)) ([7399c44](https://github.com/mahmoud-nb/surge-media/commit/7399c44f86a32671f6bf454f772df30d7571af72))
* **vue:** Add a media picker and a form field ([#135](https://github.com/mahmoud-nb/surge-media/issues/135)) ([09a0e59](https://github.com/mahmoud-nb/surge-media/commit/09a0e5909651343cef3b461dcbb193f520cd4c5a)), references [#132](https://github.com/mahmoud-nb/surge-media/issues/132)
* **vue:** Follow audio conversion in SmAudio and document it ([#131](https://github.com/mahmoud-nb/surge-media/issues/131)) ([97610ad](https://github.com/mahmoud-nb/surge-media/commit/97610ad398610bf5f69d170abb150b0d8463a7a8)), references [#128](https://github.com/mahmoud-nb/surge-media/issues/128) [#130](https://github.com/mahmoud-nb/surge-media/issues/130) [#128](https://github.com/mahmoud-nb/surge-media/issues/128)

## [0.4.1](https://github.com/mahmoud-nb/surge-media/compare/libs-v0.4.0...libs-v0.4.1) (2026-12-22)

### Bug Fixes

* **client:** Let Astro show SurgeMedia errors during a build ([#121](https://github.com/mahmoud-nb/surge-media/issues/121)) ([c6007de](https://github.com/mahmoud-nb/surge-media/commit/c6007dee7a347c9de85a81faf1eb17e1a2107eaf))

## [0.4.0](https://github.com/mahmoud-nb/surge-media/compare/libs-v0.3.1...libs-v0.4.0) (2026-12-22)

### Features

* Add component signal for views and playbacks (AN-3) ([#116](https://github.com/mahmoud-nb/surge-media/issues/116)) ([5dd6581](https://github.com/mahmoud-nb/surge-media/commit/5dd65817dfc847fef86d5391fcb006fed54b36d4)), references [#113](https://github.com/mahmoud-nb/surge-media/issues/113) [#115](https://github.com/mahmoud-nb/surge-media/issues/115) [#114](https://github.com/mahmoud-nb/surge-media/issues/114)
* **core:** Add API usage statistics and Prometheus metrics (AN-2) ([#115](https://github.com/mahmoud-nb/surge-media/issues/115)) ([0093abd](https://github.com/mahmoud-nb/surge-media/commit/0093abdfb2805bf0a76814773cd6a71a54d8202f)), references [#113](https://github.com/mahmoud-nb/surge-media/issues/113)

## [0.3.1](https://github.com/mahmoud-nb/surge-media/compare/libs-v0.3.0...libs-v0.3.1) (2026-12-21)

### Bug Fixes

* **client:** Drop the string style from surgeImage for Next.js ([#111](https://github.com/mahmoud-nb/surge-media/issues/111)) ([5a01318](https://github.com/mahmoud-nb/surge-media/commit/5a013189d8f217778fd4dd75c2530533457135f0)), references [#101](https://github.com/mahmoud-nb/surge-media/issues/101)

### Build and Distribution

* **deps:** bump the minor-updates group across 1 directory with 7 updates ([#110](https://github.com/mahmoud-nb/surge-media/issues/110)) ([a280e68](https://github.com/mahmoud-nb/surge-media/commit/a280e6848d0d75107310b31e5207514f8941a796))

## [0.3.0](https://github.com/mahmoud-nb/surge-media/compare/libs-v0.2.0...libs-v0.3.0) (2026-12-21)

### Features

* **client:** Add loading placeholders to components and integrations (IN-3) ([#101](https://github.com/mahmoud-nb/surge-media/issues/101)) ([7cf9af5](https://github.com/mahmoud-nb/surge-media/commit/7cf9af5fa3fb2e5db0c395d2ee3538eb8108be48)), references [#100](https://github.com/mahmoud-nb/surge-media/issues/100)
* **client:** Add Nuxt Image, Next.js and Astro integrations (IN-1) ([#99](https://github.com/mahmoud-nb/surge-media/issues/99)) ([61233c5](https://github.com/mahmoud-nb/surge-media/commit/61233c56bb20fa96284e0a291bd1396f97108f48))
* **client:** Add webhook verification and document webhooks (WH-3) ([#105](https://github.com/mahmoud-nb/surge-media/issues/105)) ([9ffc7fc](https://github.com/mahmoud-nb/surge-media/commit/9ffc7fc6b5df355a4f767f237e84fb26f527b216)), references [#103](https://github.com/mahmoud-nb/surge-media/issues/103) [#104](https://github.com/mahmoud-nb/surge-media/issues/104)
* **core:** Add ThumbHash and color loading placeholders (IN-2) ([#100](https://github.com/mahmoud-nb/surge-media/issues/100)) ([b3833fe](https://github.com/mahmoud-nb/surge-media/commit/b3833fe94c17987a78493d23baf989d46fddce3c))

### Build and Distribution

* **deps:** bump the minor-updates group across 1 directory with 8 updates ([#91](https://github.com/mahmoud-nb/surge-media/issues/91)) ([e89f2d1](https://github.com/mahmoud-nb/surge-media/commit/e89f2d1e2a99324a049e71f3f137475b590caaeb))
* **deps:** bump the minor-updates group across 4 directories with 3 updates ([04f2b4b](https://github.com/mahmoud-nb/surge-media/commit/04f2b4bb3594b8772f2ff2f0dfc31047a7859e6c))
* **deps:** bump the patch-updates group across 1 directory with 7 updates ([#90](https://github.com/mahmoud-nb/surge-media/issues/90)) ([91978f9](https://github.com/mahmoud-nb/surge-media/commit/91978f9555614b33390236432e770fb277bf5a10))
* **deps:** bump the patch-updates group across 1 directory with 8 updates ([1b36862](https://github.com/mahmoud-nb/surge-media/commit/1b3686251faf8478fadd67c3438559557c18efee))
* **deps:** bump the patch-updates group across 5 directories with 9 updates ([#107](https://github.com/mahmoud-nb/surge-media/issues/107)) ([6df2225](https://github.com/mahmoud-nb/surge-media/commit/6df2225f38e2e36b247960d954a42af2aba77c09))

# Changelog

All notable changes to the SurgeMedia front-end libraries — `@surge-media/client` and `@surge-media/vue`,
released together with the same version — are documented in this file. Versions follow
[Semantic Versioning](https://semver.org); entries are generated from
[Conventional Commits](https://www.conventionalcommits.org) by `pnpm release:libs`.

## [0.2.0](https://github.com/mahmoud-nb/surge-media/compare/libs-v0.1.0...libs-v0.2.0) (2026-12-08)

### Features

* **media:** Accept audio files as a new media kind, with synchronized transcripts ([#77](https://github.com/mahmoud-nb/surge-media/issues/77)) ([1bbf8c1](https://github.com/mahmoud-nb/surge-media/commit/1bbf8c1ec492cdb2dcc58646287cda9816ea2d2d))
* **video:** Stream videos with adaptive HLS and signed segments ([#67](https://github.com/mahmoud-nb/surge-media/issues/67)) ([d9c2e14](https://github.com/mahmoud-nb/surge-media/commit/d9c2e14cd3df3cf434996b8e2d2a0480819cd040))

### Bug Fixes

* Close the open CodeQL alerts on base URLs and CLI file reads ([#78](https://github.com/mahmoud-nb/surge-media/issues/78)) ([50c6eae](https://github.com/mahmoud-nb/surge-media/commit/50c6eae56f1ec36286b57f98cc7a6ae0c7ae78d2))

### Build and Distribution

* **deps:** bump the minor-updates group across 1 directory with 8 updates ([#61](https://github.com/mahmoud-nb/surge-media/issues/61)) ([f7159a9](https://github.com/mahmoud-nb/surge-media/commit/f7159a9f580bfa208f00c68b9f7d9cb93b03bf1f))
* **deps:** bump the patch-updates group across 1 directory with 4 updates ([#54](https://github.com/mahmoud-nb/surge-media/issues/54)) ([4bb9bdf](https://github.com/mahmoud-nb/surge-media/commit/4bb9bdf4681f31dd0a1738d4dc05a01abd01f3f6))
* **deps:** bump the patch-updates group across 6 directories with 5 updates ([#63](https://github.com/mahmoud-nb/surge-media/issues/63)) ([9bd1ead](https://github.com/mahmoud-nb/surge-media/commit/9bd1ead9781adce25c06d9a1aa7b6e235bfc4fc2))
* **deps:** Update Nuxt to 4.7.0 and the minor group of [#73](https://github.com/mahmoud-nb/surge-media/issues/73), with a single copy of Vue ([#74](https://github.com/mahmoud-nb/surge-media/issues/74)) ([5c982df](https://github.com/mahmoud-nb/surge-media/commit/5c982df85fc591a7932ee2314194c668604c4131)), closes [#68](https://github.com/mahmoud-nb/surge-media/issues/68), references [#63](https://github.com/mahmoud-nb/surge-media/issues/63)

## 0.1.0 (2026-11-20)

### Features

* **brand:** Draw the SurgeMedia logo and write the name SurgeMedia ([#27](https://github.com/mahmoud-nb/surge-media/issues/27)) ([329d6a6](https://github.com/mahmoud-nb/surge-media/commit/329d6a6461c464326e7ec592f612e27c57a64137))
* **client, vue:** Add file upload support with rules, queue, progress, and server integration ([82158dc](https://github.com/mahmoud-nb/surge-media/commit/82158dcd1da571831cc99e110ed06e375dc41242))
* **client, vue:** Move framework-free component logic and the theme into @surge-media/client ([a68b2a3](https://github.com/mahmoud-nb/surge-media/commit/a68b2a35a0cdf968c2fa997c1c13cef26e6e3483))
* **client:** Add file upload system with rules, progress tracking, and error handling ([eba46e1](https://github.com/mahmoud-nb/surge-media/commit/eba46e1bc41c286aa51db87e5c775743aa53b221))
* **core:** Import existing media with `surge-media import` ([#37](https://github.com/mahmoud-nb/surge-media/issues/37)) ([252a3b7](https://github.com/mahmoud-nb/surge-media/commit/252a3b7b08e6f4fd253bfccb0d5284123e39b112))
* **docs:** Add framework integration guide with client-based image and media handling ([8afd5da](https://github.com/mahmoud-nb/surge-media/commit/8afd5dabda0301dc54734af81a83b92485d6e606))
* **front:** Add @surge-media/client and @surge-media/vue with display components (phase E1) ([8eba94d](https://github.com/mahmoud-nb/surge-media/commit/8eba94dda3f50324e8df4889390d84d453ab3cd9))

### Bug Fixes

* **client:** Add messages for the demo error codes ([2c14c47](https://github.com/mahmoud-nb/surge-media/commit/2c14c47675b6a233fccfb160df6b7b823e636dc9))
* **release:** Count library commits with a single commitsPath ([#50](https://github.com/mahmoud-nb/surge-media/issues/50)) ([3d1653f](https://github.com/mahmoud-nb/surge-media/commit/3d1653ff967877d3ef4039cb689bb824827e3c24)), closes [#44](https://github.com/mahmoud-nb/surge-media/issues/44)

### Build and Distribution

* **deps-dev:** bump the minor-updates group across 1 directory with 6 updates ([#19](https://github.com/mahmoud-nb/surge-media/issues/19)) ([660b08b](https://github.com/mahmoud-nb/surge-media/commit/660b08bbddf697f990eb25fbc36e008dd12d01d4))
* **deps-dev:** bump the minor-updates group across 4 directories with 6 updates ([#33](https://github.com/mahmoud-nb/surge-media/issues/33)) ([9d5839f](https://github.com/mahmoud-nb/surge-media/commit/9d5839fad71d5b1dbac022d605d1a6cac6b7c4a8))
* **deps:** bump the minor-updates group across 1 directory with 10 updates ([#10](https://github.com/mahmoud-nb/surge-media/issues/10)) ([fdc86b5](https://github.com/mahmoud-nb/surge-media/commit/fdc86b50fdcc66e645f4ce4a186daac1a71a48d2))
* **deps:** bump the patch-updates group across 1 directory with 14 updates ([#12](https://github.com/mahmoud-nb/surge-media/issues/12)) ([3778bc8](https://github.com/mahmoud-nb/surge-media/commit/3778bc86afab75669630467c022526599f40e4c1))
* **deps:** bump the patch-updates group across 1 directory with 5 updates ([#17](https://github.com/mahmoud-nb/surge-media/issues/17)) ([c9c11c1](https://github.com/mahmoud-nb/surge-media/commit/c9c11c104f12417312a3d69f48f038ba5e91d26f))
* **deps:** bump the patch-updates group across 1 directory with 6 updates ([#36](https://github.com/mahmoud-nb/surge-media/issues/36)) ([da40438](https://github.com/mahmoud-nb/surge-media/commit/da40438e527899a6cde32ada5cc80ebd26c52b66))
* **deps:** Migrate the core to Nuxt 4.6 ([9fef7ab](https://github.com/mahmoud-nb/surge-media/commit/9fef7ab2b6ba0b8d50eb114e7d06d6abb7d0a7d9))
* **deps:** Update sharp, zod, Prisma, source-map-js and nodemailer for security fixes ([0240fb9](https://github.com/mahmoud-nb/surge-media/commit/0240fb9cb44a1480694bfaf5c90e6861e0aa8d33))
* **front:** Release and publish the front-end libraries on npm (MIT) ([223d7b7](https://github.com/mahmoud-nb/surge-media/commit/223d7b7ff0c885167a0233bf5f52c3961d4b6b1e))
* **release:** Summarize long release notes and keep the core changelog to core commits ([08cf9b5](https://github.com/mahmoud-nb/surge-media/commit/08cf9b5937d35ef1a03f6b431021fed9aeb5c40a))
