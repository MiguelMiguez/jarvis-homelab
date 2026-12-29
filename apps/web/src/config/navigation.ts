import { AudioLines, Bot, CheckSquare, Cpu, KanbanSquare, LayoutDashboard, MessagesSquare, Network, ScrollText, ShieldCheck, User, Wrench, Zap } from 'lucide-react';
import type { AppNavSection } from '../interfaces';
import { ROUTES } from './routes';

export const APP_NAME = 'JARVIS';
export const APP_TAGLINE = 'Homelab';

export const NAV_SECTIONS: readonly AppNavSection[] = [
  {
    id: 'main',
    items: [
      { id: 'dashboard', label: 'Dashboard', path: ROUTES.dashboard, icon: LayoutDashboard, end: true },
      { id: 'chat', label: 'Chat', path: ROUTES.chat, icon: MessagesSquare },
      { id: 'voice', label: 'Charla', path: ROUTES.voice, icon: AudioLines },
      { id: 'ai', label: 'IA y modelos', path: ROUTES.ai, icon: Cpu },
      { id: 'tools', label: 'Herramientas', path: ROUTES.tools, icon: Wrench },
      { id: 'productivity', label: 'Productividad', path: ROUTES.productivity, icon: CheckSquare },
      { id: 'kanban', label: 'Tablero', path: ROUTES.kanban, icon: KanbanSquare },
      { id: 'graph', label: 'Mapa mental', path: ROUTES.graph, icon: Network },
      { id: 'automations', label: 'Automatizaciones', path: ROUTES.automations, icon: Zap },
      { id: 'profile', label: 'Mi perfil', path: ROUTES.profile, icon: User },
    ],
  },
  {
    id: 'admin',
    label: 'Administración',
    items: [
      { id: 'approvals', label: 'Aprobaciones', path: ROUTES.approvals, icon: ShieldCheck, roles: ['admin'] },
      { id: 'audit', label: 'Auditoría', path: ROUTES.audit, icon: ScrollText, roles: ['admin'] },
    ],
  },
];

export const BRAND_ICON = Bot;
