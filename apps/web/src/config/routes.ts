export const ROUTES = {
  login: '/login',
  dashboard: '/',
  chat: '/chat',
  chatConversation: '/chat/:id',
  voice: '/voice',
  ai: '/ai',
  tools: '/tools',
  productivity: '/productivity',
  kanban: '/kanban',
  graph: '/graph',
  automations: '/automations',
  profile: '/profile',
  approvals: '/approvals',
  audit: '/audit',
} as const;

export function chatConversationPath(id: string): string {
  return `${ROUTES.chat}/${encodeURIComponent(id)}`;
}
