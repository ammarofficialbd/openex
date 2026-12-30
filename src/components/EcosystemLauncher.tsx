import React, { useState, useRef, useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  MessageSquare,
  FileText,
  HardDrive,
  PenTool,
  Table2,
  StickyNote,
  BookOpenCheck,
  PlayCircle,
  MessagesSquare,
  Globe,
} from 'lucide-react';
import { OpenexMark } from './BrandLogo';

export interface EcosystemApp {
  id: string;
  name: string;
  description: string;
  accentClass: string;
  Icon: React.ComponentType<{ className?: string }>;
}

export const OPENEX_ECOSYSTEM_APPS: EcosystemApp[] = [
  {
    id: 'openchat',
    name: 'openChat',
    description: 'Messaging & team AI chat',
    accentClass: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
    Icon: MessageSquare,
  },
  {
    id: 'opendocs',
    name: 'openDocs',
    description: 'Collaborative writing & docs',
    accentClass: 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300',
    Icon: FileText,
  },
  {
    id: 'opendrive',
    name: 'openDrive',
    description: 'Encrypted cloud file storage',
    accentClass: 'bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300',
    Icon: HardDrive,
  },
  {
    id: 'openboard',
    name: 'openBoard',
    description: 'Infinite whiteboard & diagrams',
    accentClass: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
    Icon: PenTool,
  },
  {
    id: 'opensheet',
    name: 'openSheet',
    description: 'Smart spreadsheets & tables',
    accentClass: 'bg-green-50 text-green-700 dark:bg-green-950/60 dark:text-green-300',
    Icon: Table2,
  },
  {
    id: 'opennote',
    name: 'openNote',
    description: 'Fast linked notes & snippets',
    accentClass: 'bg-yellow-50 text-yellow-700 dark:bg-yellow-950/60 dark:text-yellow-300',
    Icon: StickyNote,
  },
  {
    id: 'evereview',
    name: 'Evereview',
    description: 'Academic & peer-review hub',
    accentClass: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300',
    Icon: BookOpenCheck,
  },
  {
    id: 'opentube',
    name: 'openTube',
    description: 'Video knowledge & lectures',
    accentClass: 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
    Icon: PlayCircle,
  },
  {
    id: 'oddite',
    name: 'Oddite',
    description: 'Community threads & forums',
    accentClass: 'bg-orange-50 text-orange-700 dark:bg-orange-950/60 dark:text-orange-300',
    Icon: MessagesSquare,
  },
  {
    id: 'wwb',
    name: 'WWB',
    description: 'World Web Browser & index',
    accentClass: 'bg-slate-100 text-slate-700 dark:bg-zinc-800 dark:text-zinc-200',
    Icon: Globe,
  },
];

// Clean Google-style 9-dot grid icon (3 columns × 3 rows)
const NineDotsIcon: React.FC<{ className?: string }> = ({ className = 'h-5 w-5' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="currentColor"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <circle cx="6" cy="6" r="1.9" />
    <circle cx="12" cy="6" r="1.9" />
    <circle cx="18" cy="6" r="1.9" />
    <circle cx="6" cy="12" r="1.9" />
    <circle cx="12" cy="12" r="1.9" />
    <circle cx="18" cy="12" r="1.9" />
    <circle cx="6" cy="18" r="1.9" />
    <circle cx="12" cy="18" r="1.9" />
    <circle cx="18" cy="18" r="1.9" />
  </svg>
);

interface EcosystemLauncherProps {
  onSelectApp: (app: EcosystemApp) => void;
}

export const EcosystemLauncher: React.FC<EcosystemLauncherProps> = ({ onSelectApp }) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, []);

  return (
    <div ref={containerRef} className="relative flex flex-col items-end">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Openex apps"
        aria-expanded={open}
        title="Openex Apps"
        className={`inline-flex h-10 w-10 items-center justify-center rounded-full border backdrop-blur-md transition-colors cursor-pointer ${
          open
            ? 'border-emerald-500/40 bg-emerald-50/90 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300 shadow-sm'
            : 'border-zinc-200/80 dark:border-zinc-700/80 bg-white/85 dark:bg-[#17191E]/85 text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 shadow-[0_2px_10px_rgba(15,23,42,0.04)]'
        }`}
      >
        <NineDotsIcon className="h-5 w-5" />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            role="menu"
            aria-label="Openex ecosystem apps"
            className="absolute right-0 top-12 z-50 w-[312px] rounded-2xl border border-zinc-200 dark:border-zinc-700/90 bg-white/98 dark:bg-[#161920]/98 backdrop-blur-xl p-3 shadow-[0_18px_44px_rgba(15,23,42,0.12)] dark:shadow-[0_20px_50px_rgba(0,0,0,0.45)]"
          >
            <div className="flex items-center justify-between px-2 pb-2.5 mb-2 border-b border-zinc-100 dark:border-zinc-800">
              <div className="flex items-center gap-2">
                <OpenexMark className="h-4 w-4" />
                <span className="font-display text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  Openex Ecosystem
                </span>
              </div>
              <span className="text-[11px] text-zinc-400 dark:text-zinc-500 tabular-nums">
                {OPENEX_ECOSYSTEM_APPS.length} apps
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1.5 max-h-[340px] overflow-y-auto pr-0.5">
              {OPENEX_ECOSYSTEM_APPS.map((app) => {
                const Icon = app.Icon;
                return (
                  <button
                    key={app.id}
                    role="menuitem"
                    type="button"
                    title={app.description}
                    onClick={() => {
                      setOpen(false);
                      onSelectApp(app);
                    }}
                    className="group flex flex-col items-center justify-center gap-2 rounded-xl px-2 py-3 text-center hover:bg-zinc-100/90 dark:hover:bg-zinc-800/80 transition-colors cursor-pointer"
                  >
                    <div
                      className={`flex h-10 w-10 items-center justify-center rounded-xl transition-transform duration-150 group-hover:scale-105 ${app.accentClass}`}
                    >
                      <Icon className="h-5 w-5" />
                    </div>
                    <span className="w-full truncate text-[12px] font-medium text-zinc-800 dark:text-zinc-200">
                      {app.name}
                    </span>
                  </button>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
