# ROYALCODE web
OpenCode (MIT, anomalyco/opencode) ভিত্তিক coding agent web।
Not affiliated with OpenCode/Anomaly. License notice: upstream MIT license প্রযোজ্য।
Render free service `royalcode-web`, Docker runtime, OPENCODE_PASSWORD env দিয়ে সুরক্ষিত।

## Zip / file upload
- Site-এ bottom-left **📦 Zip upload** button, অথবা সরাসরি `/royal-upload`।
- OpenCode password দিয়ে zip/single file upload (max 50MB, খুললে max 250MB / 5000 file)।
- File extract হয় `/tmp/royal-uploads/<name>-<timestamp>/`-এ; success page exact
  project path দেখায় — OpenCode-এ **Choose project** দিয়ে সেই path select করে
  chat-এ `@filename` ব্যবহার করো।
- Upload করা code auto-run হয় না। Zip-slip/symlink entry reject হয়।
- ⚠️ Render free sleep/restart-এ upload করা file মুছে যেতে পারে; important code GitHub-এ রাখো।
