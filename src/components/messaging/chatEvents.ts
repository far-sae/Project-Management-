// Signals between the parts of chat that do not sit in the same place of the page.

/**
 * Fired on window when somebody asks for a project's chat from the "Messages"
 * button. The project page listens and opens its chat, also when it is the
 * page that is already showing. The detail is `{ projectId }`.
 */
export const OPEN_PROJECT_CHAT_EVENT = 'taskcalendar:open-project-chat';
export interface OpenProjectChatDetail {
  projectId: string;
}

/** Where the project page remembers whether its chat is open ('1' or '0'). */
export const PROJECT_CHAT_OPEN_KEY = 'project_right_rail_open';
