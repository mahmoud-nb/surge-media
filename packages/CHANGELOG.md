# Changelog

All notable changes to the SurgeMedia front-end libraries — `@surge-media/client` and `@surge-media/vue`,
released together with the same version — are documented in this file. Versions follow
[Semantic Versioning](https://semver.org); entries are generated from
[Conventional Commits](https://www.conventionalcommits.org) by `pnpm release:libs`.

* chore(release): v0.2.0 (5be74f8)
* feat(website): Add a light modern theme with Lumen effects (#76) (261a2e7)
* build(deps): Raise glob and minimatch to their fixed majors through overrides (#83) (2a79eb6)
* build(docker): Pin the Node.js base image by digest, kept current by Dependabot (#79) (df2a650)
* fix: Close the open CodeQL alerts on base URLs and CLI file reads (#78) (50c6eae)
* feat(media): Accept audio files as a new media kind, with synchronized transcripts (#77) (1bbf8c1)
* feat(video): Stream videos with adaptive HLS and signed segments (#67) (d9c2e14)
* build(deps-dev): bump the minor-updates group across 2 directories with 2 updates (#82) (b675080)
* build(deps): bump the patch-updates group across 4 directories with 4 updates (#81) (7d43544)
* build(deps): Add the two tar advisories of 2026-12-07 to the audit exceptions (#84) (1b7058c)
* ci(deps): bump the github-actions group across 1 directory with 3 updates (#80) (29724a1)
* build(deps-dev): bump the minor-updates group across 1 directory with 3 updates (#75) (e0702f9)
* build(deps): bump the patch-updates group across 6 directories with 5 updates (#63) (9bd1ead)
* build(deps): Update Nuxt to 4.7.0 and the minor group of #73, with a single copy of Vue (#74) (5c982df)
* build(deps): Update cross-spawn, ws and tar, and add tar 7 audit exceptions (#68) (1b39732)
* ci(deps): bump the github-actions group across 1 directory with 5 updates (#62) (d0cb89d)
* build(deps): bump the minor-updates group across 1 directory with 8 updates (#61) (f7159a9)
* build(deps): bump the patch-updates group across 1 directory with 4 updates (#54) (4bb9bdf)
* docs(license): Ask free users to mention SurgeMedia, without making it a condition (#59) (36b9cd4)
* docs: Proofread the website, README, setup guide and interface texts (#58) (65c1681)
* fix: delete EI company name (#57) (f4c36c5)
* ci(release): Give Latest back to the core after a libraries release (#56) (60a822a)
* build(deps): bump the minor-updates group across 2 directories with 7 updates (#46) (afee539)
* docs(release): Fill the libraries changelog for 0.1.0 (#51) (ad5358c)

# Changelog

All notable changes to the SurgeMedia front-end libraries — `@surge-media/client` and `@surge-media/vue`,
released together with the same version — are documented in this file. Versions follow
[Semantic Versioning](https://semver.org); entries are generated from
[Conventional Commits](https://www.conventionalcommits.org) by `pnpm release:libs`.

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
