# Modified axe-core source

Sniptale uses axe-core 4.14.1 under MPL-2.0. Keep the original copyright notices and LICENSE. Get the changes from [sniptale-dependency-source-0.6.0.zip](https://github.com/lrozhkov/sniptale/releases/download/v0.6.0/sniptale-dependency-source-0.6.0.zip). The extension uses globalThis and precompiled rules. It rejects compilation of text at run time.

Get the [original package](https://registry.npmjs.org/axe-core/-/axe-core-4.14.1.tgz).

Check the package against `sha512-FHfa+lmNjQZfJz1q8wKqIDwC6DExcHt/pkjNQb09a3NPjCKg2rhu5qb2S4r76ASyFNNtuFooJpZe37OgudVGtQ==`.

Check the package integrity before extraction. Check the SHA-256 digests of LICENSE, source.patch and patch-payload.json.gz against patch-manifest.json. Compare the digest of the original axe.js with beforeSha256. Use gunzipSync and JSON.parse to read the compressed UTF-8 data. Write only the value of the axe.js key to axe.js in the extracted package. Compare its digest with afterSha256. Use source.patch to examine the same changes.
