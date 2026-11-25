import type { ToolHandlers } from "./context.js";
import { computer } from "./computer.js";
import { find } from "./find.js";
import { formInput } from "./formInput.js";
import { gifCreator } from "./gifCreator.js";
import { getPageText } from "./getPageText.js";
import { javascriptTool } from "./javascriptTool.js";
import { navigate } from "./navigate.js";
import { readConsoleMessages } from "./readConsoleMessages.js";
import { readNetworkRequests } from "./readNetworkRequests.js";
import { readPage } from "./readPage.js";
import { resizeWindow } from "./resizeWindow.js";
import { shortcutsExecute } from "./shortcutsExecute.js";
import { shortcutsList } from "./shortcutsList.js";
import { shortcutsSave } from "./shortcutsSave.js";
import { tabsContextMcp } from "./tabsContext.js";
import { tabsCreateMcp } from "./tabsCreate.js";
import { updatePlan } from "./updatePlan.js";
import { uploadImage } from "./uploadImage.js";

/** One entry per tool. */
export const handlers: ToolHandlers = {
  tabs_context_mcp: tabsContextMcp,
  tabs_create_mcp: tabsCreateMcp,
  read_page: readPage,
  find,
  get_page_text: getPageText,
  javascript_tool: javascriptTool,
  computer,
  form_input: formInput,
  upload_image: uploadImage,
  navigate,
  resize_window: resizeWindow,
  read_console_messages: readConsoleMessages,
  read_network_requests: readNetworkRequests,
  gif_creator: gifCreator,
  shortcuts_list: shortcutsList,
  shortcuts_execute: shortcutsExecute,
  shortcuts_save: shortcutsSave,
  update_plan: updatePlan,
};
