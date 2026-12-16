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

export const FilePlusIcon: FC<IconProps> = (props) => (
  <IconBase {...props}>
    <path d="M7 3h7l5 5v13H7z" />
    <path d="M14 3v5h5" />
    <path d="M12 11v6M9 14h6" />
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

export const MoreIcon: FC<IconProps> = (props) => (
  <IconBase {...props} fill="currentColor" strokeWidth={0}>
    <circle cx="5" cy="12" r="1.8" />
    <circle cx="12" cy="12" r="1.8" />
    <circle cx="19" cy="12" r="1.8" />
  </IconBase>
);

export const TaskIcon: FC<IconProps> = (props) => (
  <IconBase {...props}>
    <path d="M4 6h16M4 12h16M4 18h10" />
    <circle cx="18" cy="18" r="2" />
  </IconBase>
);

export const ArrowUpIcon: FC<IconProps> = (props) => (
  <IconBase {...props}>
    <path d="M12 19V5M6 11l6-6 6 6" />
  </IconBase>
);

export const UploadIcon: FC<IconProps> = (props) => (
  <IconBase {...props}>
    <path d="M12 15V4M7 9l5-5 5 5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" />
  </IconBase>
);

export const DownloadIcon: FC<IconProps> = (props) => (
  <IconBase {...props}>
    <path d="M12 4v11M7 10l5 5 5-5M4 19h16" />
  </IconBase>
);

export const ArchiveIcon: FC<IconProps> = (props) => (
  <IconBase {...props}>
    <rect x="3" y="4" width="18" height="5" rx="1" />
    <path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4" />
  </IconBase>
);

export const ZipIcon: FC<IconProps> = (props) => (
  <IconBase {...props}>
    <path d="M7 3h10v18H7z" />
    <path d="M12 3v4M12 9v2M12 13v2M12 17v2" />
    <path d="M9.5 21v-3h5v3" />
  </IconBase>
);

export const ValidateIcon: FC<IconProps> = (props) => (
  <IconBase {...props}>
    <circle cx="12" cy="12" r="9" />
    <path d="m8.5 12.5 2.5 2.5 4.5-5" />
  </IconBase>
);

export const RefreshIcon: FC<IconProps> = (props) => (
  <IconBase {...props}>
    <path d="M20 11a8 8 0 0 0-14.5-4.5L4 8.5M4 4v4.5h4.5M4 13a8 8 0 0 0 14.5 4.5L20 15.5M20 20v-4.5h-4.5" />
  </IconBase>
);

export const FolderPlusIcon: FC<IconProps> = (props) => (
  <IconBase {...props}>
    <path d="M3 7h6l2 2h10v8.5A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5z" />
    <path d="M12 11v5M9.5 13.5h5" />
  </IconBase>
);

export const TrashIcon: FC<IconProps> = (props) => (
  <IconBase {...props}>
    <path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13M10 11v6M14 11v6" />
  </IconBase>
);

export const ClearSelectionIcon: FC<IconProps> = (props) => (
  <IconBase {...props}>
    <rect x="3.5" y="3.5" width="17" height="17" rx="2" strokeDasharray="3 2.5" />
    <path d="m9 9 6 6M15 9l-6 6" />
  </IconBase>
);

export const SquareCheckIcon: FC<IconProps> = (props) => (
  <IconBase {...props}>
    <rect x="3.5" y="3.5" width="17" height="17" rx="2" />
    <path d="m8 12 3 3 5-6" />
  </IconBase>
);

export const CopyIcon: FC<IconProps> = (props) => (
  <IconBase {...props}>
    <rect x="8" y="8" width="12" height="12" rx="2" />
    <path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" />
  </IconBase>
);

export const MoveIcon: FC<IconProps> = (props) => (
  <IconBase {...props}>
    <path d="M3 12h13M12 7l5 5-5 5M21 5v14" />
  </IconBase>
);

export const MenuIcon: FC<IconProps> = (props) => (
  <IconBase {...props}>
    <path d="M4 6h16M4 12h16M4 18h16" />
  </IconBase>
);

export const PencilIcon: FC<IconProps> = (props) => (
  <IconBase {...props}>
    <path d="m4 20 1-4L16.5 4.5a2.12 2.12 0 0 1 3 3L8 19l-4 1z" />
  </IconBase>
);

export const ArrowDownIcon: FC<IconProps> = (props) => (
  <IconBase {...props}>
    <path d="M12 5v14M6 13l6 6 6-6" />
  </IconBase>
);
