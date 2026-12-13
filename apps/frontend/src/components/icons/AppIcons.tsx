import type { FC, SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

const IconBase: FC<IconProps> = ({ children, ...props }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} {...props}>
    {children}
  </svg>
);

export const FolderIcon: FC<IconProps> = (props) => (
  <IconBase {...props}>
    <path d="M3 7h6l2 2h10v8.5A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5z" />
  </IconBase>
);

export const FileIcon: FC<IconProps> = (props) => (
  <IconBase {...props}>
    <path d="M7 3h7l5 5v13H7z" />
    <path d="M14 3v5h5" />
  </IconBase>
);

export const SearchIcon: FC<IconProps> = (props) => (
  <IconBase {...props}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </IconBase>
);

export const StorageIcon: FC<IconProps> = (props) => (
  <IconBase {...props}>
    <ellipse cx="12" cy="6" rx="8" ry="3" />
    <path d="M4 6v6c0 1.66 3.58 3 8 3s8-1.34 8-3V6" />
    <path d="M4 12v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6" />
  </IconBase>
);

export const PinIcon: FC<IconProps> = (props) => (
  <IconBase {...props}>
    <path d="M9 3h6l-1.2 5 2.2 2.2V12H8v-1.8L10.2 8z" />
    <path d="M12 12v9" />
  </IconBase>
);

export const PlusIcon: FC<IconProps> = (props) => (
  <IconBase {...props}>
    <path d="M12 5v14M5 12h14" />
  </IconBase>
);

export const CloseIcon: FC<IconProps> = (props) => (
  <IconBase {...props}>
    <path d="m6 6 12 12M18 6 6 18" />
  </IconBase>
);

export const TaskIcon: FC<IconProps> = (props) => (
  <IconBase {...props}>
    <path d="M4 6h16M4 12h16M4 18h10" />
    <circle cx="18" cy="18" r="2" />
  </IconBase>
);
