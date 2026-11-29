import { useEffect, useState } from 'react';

interface AvatarProps {
  name: string;
  src?: string;
  size?: 'sm' | 'md' | 'lg';
  highlight?: 'emerald' | 'rose' | 'amber' | 'none';
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  sm: 'w-9 h-9 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-14 h-14 text-base',
};

const RING_CLASSES: Record<NonNullable<AvatarProps['highlight']>, string> = {
  emerald: 'ring-2 ring-emerald-400/60',
  rose: 'ring-2 ring-rose-500/60',
  amber: 'ring-2 ring-amber-400/60',
  none: 'ring-1 ring-white/15',
};

export function Avatar({ name, src, size = 'md', highlight = 'none' }: AvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [src]);

  const initials = name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');

  return (
    <div
      className={`relative shrink-0 rounded-full overflow-hidden bg-gradient-to-br from-slate-700/80 to-slate-900 flex items-center justify-center font-display font-semibold text-slate-200 ${SIZE_CLASSES[size]} ${RING_CLASSES[highlight]}`}
    >
      {src && !imgFailed ? (
        <img
          src={src}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <span aria-hidden="true">{initials || '?'}</span>
      )}
    </div>
  );
}
