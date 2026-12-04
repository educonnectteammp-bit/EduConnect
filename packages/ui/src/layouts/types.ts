import type { ComponentType, ReactNode } from 'react';

export interface NavItem {
  to: string;
  label: string;
  icon?: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  /** Match the path exactly (use for "/" so it isn't active everywhere). */
  end?: boolean;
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
  footer?: ReactNode;
}
