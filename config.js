// Runtime settings, read once at page load. The container image rewrites this file from its
// environment at start (see README.md). Empty values select the automatic default.
window.SLS_UI_CONFIG = {
  apiBase: '',         // sls HTTP API. Empty: http://<page host>:8080 on http pages, same origin on https pages
  srtHost: '',         // host in srt:// and srtla:// URLs. Empty: host of apiBase
  srtSenderPort: 4001, // SRT publish
  srtPlayerPort: 4000, // SRT play
  srtlaPort: 5000,     // SRTLA publish. '' or 'off': no SRTLA URL
  legacyUiPort: '',    // port of the old management UI on this host. Empty: no "Old UI" link
};
