/* global chrome, document */
// Logs and throws in the isolated world of a content script, as wallet extensions do. The page
// dispatches "ext-log", so the stack of the listener also has a page frame. It also adds
// inject.js to the page, which then runs in the page main world.
console.log("ext: content script loaded");
document.addEventListener("ext-log", () => console.warn("ext: content script event"));
document.addEventListener("ext-log", () => {
  throw new Error("ext: content script boom");
});
const script = document.createElement("script");
script.src = chrome.runtime.getURL("inject.js");
document.documentElement.append(script);
