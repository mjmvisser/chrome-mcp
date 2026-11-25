/* global document, window */
// Runs in the page main world from a chrome-extension: URL. Chrome calls the message listeners
// from a task, so their stacks have only chrome-extension: frames.
console.log("ext: injected script loaded");
const isLog = (event) => event.data === "ext-log";
window.addEventListener("message", (event) => {
  if (isLog(event)) console.warn("ext: injected script message");
});
window.addEventListener("message", (event) => {
  if (isLog(event)) throw new Error("ext: injected script boom");
});
window.addEventListener("message", (event) => {
  if (isLog(event)) document.documentElement.dataset.extLogged = "1";
});
document.documentElement.dataset.extInjected = "1";
