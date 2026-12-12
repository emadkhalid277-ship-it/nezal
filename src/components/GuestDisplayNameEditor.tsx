import React from 'react';
import { Eye, RotateCcw, UserCheck } from 'lucide-react';
import {
  PLAYER_NAME_MAX_LEN,
  PLAYER_NAME_MIN_LEN,
  validatePlayerDisplayName,
} from '../utils/playerDisplayName';

interface GuestDisplayNameEditorProps {
  value: string;
  currentAccountName: string;
  onChange: (next: string) => void;
  role?: 'player' | 'spectator';
  idPrefix?: string;
}

export const GuestDisplayNameEditor: React.FC<GuestDisplayNameEditorProps> = ({
  value,
  currentAccountName,
  onChange,
  role = 'player',
  idPrefix = 'guest-name',
}) => {
  const validation = validatePlayerDisplayName(value);
  const charCount = [...validation.normalized].length;
  const trimmedAccount = currentAccountName.trim();
  const canResetToAccount =
    Boolean(trimmedAccount) && value.trim() !== trimmedAccount;

  return (
    <div className="space-y-2.5 rounded-2xl bg-[#F7F8F1] dark:bg-[#1E2722] border border-[#E5E8DD] dark:border-[#2B3830] p-3.5 sm:p-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <label
          htmlFor={`${idPrefix}-input`}
          className="text-xs font-bold text-[#1B1F1C] dark:text-[#F1F4EE] flex items-center gap-1.5"
        >
          <UserCheck className="w-4 h-4 text-[#14543D] dark:text-[#5CE0A4]" />
          <span>اسم العرض في المباراة:</span>
        </label>
        <div className="flex items-center gap-2">
          {trimmedAccount && (
            <span className="text-[11px] text-[#52574E] dark:text-[#B5BFB7]">
              الاسم الحالي:{' '}
              <strong className="text-[#14543D] dark:text-[#5CE0A4]">{trimmedAccount}</strong>
            </span>
          )}
          {canResetToAccount && (
            <button
              type="button"
              onClick={() => onChange(trimmedAccount)}
              className="text-[11px] font-bold text-[#F07842] hover:text-[#D9632E] inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>استعادة</span>
            </button>
          )}
        </div>
      </div>

      <div className="relative">
        <input
          id={`${idPrefix}-input`}
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          maxLength={PLAYER_NAME_MAX_LEN + 8}
          placeholder={`اكتب اسمك (${PLAYER_NAME_MIN_LEN}–${PLAYER_NAME_MAX_LEN} حرفاً)...`}
          className={`w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-[#FFFFFF] dark:bg-[#171E1A] border outline-none text-sm font-bold text-[#1B1F1C] dark:text-[#F1F4EE] transition-colors ${
            validation.valid
              ? 'border-[#E5E8DD] dark:border-[#2B3830] focus:border-[#14543D]'
              : 'border-rose-400 focus:border-rose-500'
          }`}
          required
        />
      </div>

      <div className="flex items-center justify-between gap-2 flex-wrap text-[11px]">
        <div className="flex items-center gap-1.5 min-w-0">
          <Eye className="w-3.5 h-3.5 text-[#F07842] shrink-0" />
          <span className="text-[#52574E] dark:text-[#B5BFB7] shrink-0">سيظهر للمضيف هكذا:</span>
          <span className="font-bold px-2 py-0.5 rounded-lg bg-[#FFFFFF] dark:bg-[#171E1A] border border-[#E5E8DD] dark:border-[#2B3830] text-[#14543D] dark:text-[#5CE0A4] truncate max-w-[180px]">
            {validation.normalized || '—'}
          </span>
          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#EAF2EE] dark:bg-[#143326] text-[#14543D] dark:text-[#5CE0A4] shrink-0">
            {role === 'spectator' ? 'مشاهد' : 'ضيف'}
          </span>
        </div>
        <span
          className={`font-mono tabular-nums font-bold shrink-0 ${
            charCount < PLAYER_NAME_MIN_LEN || charCount > PLAYER_NAME_MAX_LEN
              ? 'text-rose-600 dark:text-rose-400'
              : 'text-[#52574E] dark:text-[#B5BFB7]'
          }`}
        >
          {charCount}/{PLAYER_NAME_MAX_LEN}
        </span>
      </div>

      {!validation.valid && validation.error && (
        <p className="text-xs font-bold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/60 rounded-xl px-3 py-2">
          {validation.error}
        </p>
      )}
    </div>
  );
};
