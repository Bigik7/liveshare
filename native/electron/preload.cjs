const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("livesharePicker", {
  choose(id) {
    ipcRenderer.send("liveshare-screen", id);
  },
  cancel() {
    ipcRenderer.send("liveshare-screen", "");
  },
});
