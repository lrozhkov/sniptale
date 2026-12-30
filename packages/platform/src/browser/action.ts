/**
 * Shared browser action seam for popup opening, badge, and title updates.
 */
interface BrowserActionAdapter {
  getPopup(details: chrome.action.TabDetails): Promise<string>;
  setPopup(details: chrome.action.PopupDetails): Promise<void>;
  openPopup(options?: chrome.action.OpenPopupOptions): Promise<void>;
  setIcon(details: Parameters<typeof chrome.action.setIcon>[0]): Promise<void>;
  getTitle(details: chrome.action.TabDetails): Promise<string>;
  setBadgeTextColor(details: chrome.action.BadgeColorDetails): Promise<void>;
  setTitle(details: chrome.action.TitleDetails): Promise<void>;
  setBadgeText(details: chrome.action.BadgeTextDetails): Promise<void>;
  setBadgeBackgroundColor(details: chrome.action.BadgeColorDetails): Promise<void>;
}

export const browserAction: BrowserActionAdapter = {
  getPopup(details) {
    return chrome.action.getPopup(details);
  },

  setPopup(details) {
    return chrome.action.setPopup(details);
  },

  openPopup(options) {
    return options ? chrome.action.openPopup(options) : chrome.action.openPopup();
  },

  setIcon(details) {
    return chrome.action.setIcon(details);
  },

  getTitle(details) {
    return chrome.action.getTitle(details);
  },

  setBadgeTextColor(details) {
    return chrome.action.setBadgeTextColor(details);
  },

  setTitle(details) {
    return chrome.action.setTitle(details);
  },

  setBadgeText(details) {
    return chrome.action.setBadgeText(details);
  },

  setBadgeBackgroundColor(details) {
    return chrome.action.setBadgeBackgroundColor(details);
  },
};
