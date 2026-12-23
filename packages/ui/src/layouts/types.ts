import type { ComponentType, ReactNode } from 'react';

export interface NavItem {
  to: string;
  label: string;
  icon?: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  /** Match the path exactly (use for "/" so it isn't active everywhere). */
  end?: boolean;
  /** Group heading shown above the first item of each section (sidebar and drawer). */
  section?: string;
  /**
   * Bottom tab bar only: when any item is primary, the bar shows the primary items
   * and a "More" menu with the rest (phones and tablets get room to tap).
   */
  primary?: boolean;
  /** A small count shown beside the label (unread messages...). */
  badge?: number;
}

export interface BrandProps {
  /** Product name shown next to the mark, e.g. "EduConnect". */
  name: string;
  /** Small caption under the name, e.g. "Staff" or "Parents & Students". */
  caption?: string;
}

export interface LayoutProps {
  brand: BrandProps;
  navItems: NavItem[];
  /** Right side of the top bar (user menu, environment badge…). */
  headerActions?: ReactNode;
  /** Left/centre of the top bar after the menu button (e.g. global search). */
  headerContent?: ReactNode;
  footer?: ReactNode;
}
