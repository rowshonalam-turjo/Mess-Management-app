import type { MemberBalanceStatus, Role } from '../types/mess';

export function RoleBadge({ role }: { role: Role }) {
  if (role === 'super_admin') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold tracking-[0.06em] uppercase bg-emerald-500/15 text-[#34D399] border border-emerald-400/30 whitespace-nowrap shrink-0">
        Super Admin
      </span>
    );
  }
  if (role === 'manager') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold tracking-[0.06em] uppercase bg-amber-500/15 text-[#FBBF24] border border-amber-400/30 whitespace-nowrap shrink-0">
        Manager
      </span>
    );
  }
  return null;
}

export function BalanceStatusBadge({ status }: { status: MemberBalanceStatus }) {
  if (status === 'DUE') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold tracking-[0.06em] uppercase bg-rose-500/15 text-[#FB7185] border border-rose-500/30 whitespace-nowrap shrink-0">
        Due
      </span>
    );
  }
  if (status === 'AHEAD') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold tracking-[0.06em] uppercase bg-emerald-500/15 text-[#34D399] border border-emerald-400/30 whitespace-nowrap shrink-0">
        Ahead
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold tracking-[0.06em] uppercase bg-slate-500/15 text-slate-300 border border-slate-400/25 whitespace-nowrap shrink-0">
      Settled
    </span>
  );
}

export function ApprovalBadge({ status }: { status: 'approved' | 'pending' }) {
  if (status === 'pending') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold tracking-[0.06em] uppercase bg-amber-500/15 text-[#FBBF24] border border-amber-400/30 whitespace-nowrap shrink-0">
        Pending
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold tracking-[0.06em] uppercase bg-emerald-500/15 text-[#34D399] border border-emerald-400/30 whitespace-nowrap shrink-0">
      Approved
    </span>
  );
}
