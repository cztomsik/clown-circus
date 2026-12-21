// ── icon set ────────────────────────────────────────────────────────────────
// Thin Lucide adapters (lucide-preact, ISC): one named component per icon,
// fixed size/stroke, no props, inheriting `currentColor`. The AppIcon brand
// mark and IcCollapseAll are bespoke.

import {
  ArrowRight,
  ArrowUp,
  Archive,
  Check,
  ChevronDown,
  ChevronsUpDown,
  CircleX,
  EllipsisVertical,
  Eye,
  ImagePlus,
  Menu,
  Moon,
  Pencil,
  Plus,
  Square,
  SquareTerminal,
  Sun,
  Trash,
  X,
  Zap,
} from 'lucide-preact';

// The brand mark: a gradient rounded square with a right arrow; used on the empty state.
export const AppIcon = () => (
  <span class="w-[25px] h-[25px] rounded-[7px] grid place-items-center flex-none text-white"
        style={{ background: 'linear-gradient(145deg, #5ac8fa, #0a84ff)', boxShadow: 'inset 0 .5px 0 rgba(255,255,255,.5), 0 1px 2px rgba(255,255,255,.18)' }}>
    <ArrowRight size={14} strokeWidth={2.2} />
  </span>
);
export const IcHamburger = () => <Menu size={16} strokeWidth={2} />;
export const IcDots = () => <EllipsisVertical size={16} strokeWidth={2.2} />;
export const IcSun = () => <Sun size={16} strokeWidth={1.8} />;
export const IcMoon = () => <Moon size={16} strokeWidth={1.8} />;
export const IcChevron = () => <ChevronsUpDown size={10} strokeWidth={2.4} />;
// Single down-chevron (project-group collapse indicator; rotated -90° by the caller when folded).
export const IcChevronDown = () => <ChevronDown size={10} strokeWidth={2.4} />;

export const IcCheck = () => <Check size={15} strokeWidth={2.6} />;
// Compact check inside a checkbox (the sidebar's setting rows).
export const IcCheckSm = () => <Check size={9} strokeWidth={3.5} />;
// "Collapse all folders" (sidebar header): a bar over a down chevron.
export const IcCollapseAll = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4h16"/><path d="m8 10 4 4 4-4"/></svg>
);
// Errored-session marker (sidebar status line): a circled cross.
export const IcError = () => <CircleX size={10} strokeWidth={2.4} />;
export const IcX = () => <X size={14} strokeWidth={2.2} />;
export const IcEye = () => <Eye size={13} strokeWidth={1.8} />;

// ── session actions (the header ⋮ menu) ─────────────────────────────────────
export const IcCode = () => <SquareTerminal size={15} strokeWidth={1.9} />;
export const IcArchive = () => <Archive size={15} strokeWidth={1.9} />;
export const IcTrash = () => <Trash size={15} strokeWidth={1.9} />;

// ── provider picker (the row ⋮ menus + the add/edit form) ───────────────────
export const IcPencil = () => <Pencil size={15} strokeWidth={1.9} />;
export const IcBolt = () => <Zap size={15} strokeWidth={1.9} />;

// ── composer + forms ────────────────────────────────────────────────────────
export const IcPlus = () => <Plus size={15} strokeWidth={2.2} />;
export const IcSend = () => <ArrowUp size={16} strokeWidth={2.4} />;
export const IcStop = () => <Square size={11} strokeWidth={0} fill="currentColor" />;
export const IcAttach = () => <ImagePlus size={17} strokeWidth={1.8} />;