import React, { forwardRef, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

export interface PasswordInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  containerClassName?: string;
  toggleTestId?: string;
  showLabel?: string;
  hideLabel?: string;
  showToggle?: boolean;
}

export const PasswordInput = forwardRef<HTMLInputElement, PasswordInputProps>(
  function PasswordInput(
    {
      className = '',
      containerClassName = '',
      toggleTestId,
      showLabel = 'Afficher le mot de passe',
      hideLabel = 'Masquer le mot de passe',
      showToggle = true,
      disabled,
      ...rest
    },
    ref,
  ) {
    const [visible, setVisible] = useState(false);
    const hasWidth = /\bw-/.test(className);
    const inputClasses = `${hasWidth ? '' : 'w-full '}${className} ${showToggle ? 'pr-10' : ''}`.trim();

    return (
      <div className={`relative ${containerClassName}`.trim()}>
        <input
          {...rest}
          ref={ref}
          disabled={disabled}
          type={showToggle && visible ? 'text' : 'password'}
          className={inputClasses}
        />
        {showToggle && (
          <button
            type="button"
            disabled={disabled}
            data-testid={toggleTestId}
            aria-label={visible ? hideLabel : showLabel}
            aria-pressed={visible}
            title={visible ? hideLabel : showLabel}
            onClick={() => setVisible((prev) => !prev)}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded text-[var(--rm-ink-muted,#64748B)] hover:text-[var(--rm-ink,#182333)] focus:outline-none focus:ring-2 focus:ring-[#FF8738]/40 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {visible ? (
              <EyeOff className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Eye className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        )}
      </div>
    );
  },
);
