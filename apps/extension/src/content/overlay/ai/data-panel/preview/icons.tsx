import { ContentStrokeIcon } from '../../../icons/icons';

export function ExpandChevronIcon({ expanded, size }: { expanded: boolean; size: 10 | 13 }) {
  return (
    <ContentStrokeIcon
      width={size}
      height={size}
      strokeWidth="2.5"
      className="sniptale-expand-icon"
      style={{ transform: expanded ? 'rotate(0deg)' : 'rotate(-90deg)' }}
    >
      <polyline points="6 9 12 15 18 9" />
    </ContentStrokeIcon>
  );
}

export function CheckIcon() {
  return (
    <ContentStrokeIcon width="12" height="12" strokeWidth="2.5">
      <polyline points="20 6 9 17 4 12" />
    </ContentStrokeIcon>
  );
}

export function CheckboxIcon() {
  return (
    <ContentStrokeIcon width="10" height="10" strokeWidth="2.5">
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <polyline points="9 11 12 14 20 6" />
    </ContentStrokeIcon>
  );
}
