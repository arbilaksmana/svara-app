'use client';

import { useId } from 'react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { StateLink } from '../lib/state';
import { BusyButton } from '../components/BusyButton';
import { Button, buttonVariants } from '../components/ui/button';
import { Badge } from '../components/ui/badge';
import { Card, CardContent } from '../components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '../components/ui/alert';
import { Checkbox } from '../components/ui/checkbox';
import { Label } from '../components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../components/ui/dialog';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '../components/ui/tooltip';
import { cn } from '../lib/utils';
import type { ClassIcon } from '../components/rune-icon';

const ACTION_TRANSITION = 'transition-[scale,background-color,border-color,color,box-shadow] duration-150 ease-out';
const LINK_PRESS = `${ACTION_TRANSITION} motion-safe:active:scale-[0.96]`;
export const CREATOR_PRESS = `${ACTION_TRANSITION} motion-safe:enabled:not-aria-disabled:active:scale-[0.96]`;
export const CREATOR_MENU_OPEN = 'aria-expanded:border-action aria-expanded:bg-action-soft aria-expanded:text-action';
export const CREATOR_ENTER = 'transition-opacity duration-150 ease-out starting:opacity-0';

export function CreatorSwitch({ label, accessibleLabel, checked, onChange, disabled }: {
  label: string;
  accessibleLabel?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="flex min-h-11 items-center gap-2 text-body-sm text-ink has-[:disabled]:text-ink-muted has-[:enabled]:cursor-pointer">
      <input type="checkbox" role="switch" className="peer sr-only" aria-label={accessibleLabel} checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span
        aria-hidden="true"
        className={cn(
          'relative h-6 w-11 shrink-0 rounded-full bg-n200 ring-1 ring-control-border ring-inset transition-[background-color,box-shadow] duration-150 ease-out',
          'peer-checked:bg-action peer-checked:ring-transparent peer-disabled:opacity-50 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring',
          'after:absolute after:start-1 after:top-1 after:size-4 after:rounded-full after:bg-white peer-checked:after:translate-x-5 rtl:peer-checked:after:-translate-x-5',
          'motion-safe:after:transition-[translate] motion-safe:after:duration-150 motion-safe:after:ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:after:transition-none',
        )}
      />
      {label}
    </label>
  );
}

export function CreatorFormDialog({
  open,
  title,
  description,
  onClose,
  onCloseAutoFocus,
  children,
  className,
}: {
  open: boolean;
  title: string;
  description: ReactNode;
  onClose: () => void;
  onCloseAutoFocus?: (event: Event) => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus} className={cn('max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain sm:max-w-lg', className)}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

export function CreatorConfirmDialog({
  open,
  title,
  detail,
  confirmLabel = 'Hapus',
  cancelLabel = 'Batal',
  tone = 'danger',
  busy = false,
  onConfirm,
  onClose,
  onCloseAutoFocus,
  children,
}: {
  open: boolean;
  title: string;
  detail: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  onCloseAutoFocus?: (event: Event) => void;
  children?: ReactNode;
}) {
  return (
    <CreatorFormDialog open={open} title={title} description={detail} onClose={() => { if (!busy) onClose(); }} onCloseAutoFocus={onCloseAutoFocus}>
      {children}
      <DialogFooter className="flex-col">
        <BusyButton type="button" variant="outline" className={CREATOR_PRESS} onClick={onClose} disabled={busy}>
          {cancelLabel}
        </BusyButton>
        <BusyButton type="button" variant={tone} className={CREATOR_PRESS} onClick={onConfirm} loading={busy}>
          {confirmLabel}
        </BusyButton>
      </DialogFooter>
    </CreatorFormDialog>
  );
}

export function ProfileField({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-1', className)}>
      <dt className="text-caption text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-body-sm text-foreground">{children}</dd>
    </div>
  );
}

const CREATOR_BANNER_TONES = {
  neutral: 'border-border bg-muted/40',
  info: 'border-sky-200 bg-sky-50 text-sky-950',
  success: 'border-emerald-200 bg-emerald-50 text-emerald-950',
  warning: 'border-amber-200 bg-amber-50 text-amber-950',
  danger: 'border-destructive/30 bg-destructive/5',
} as const;

export function CreatorBanner({
  tone = 'info',
  title,
  children,
}: {
  tone?: keyof typeof CREATOR_BANNER_TONES;
  title: string;
  children: ReactNode;
}) {
  return (
    <Alert role={tone === 'danger' || tone === 'warning' ? 'alert' : 'status'} variant={tone === 'danger' ? 'destructive' : 'default'} className={CREATOR_BANNER_TONES[tone]}>
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription className={tone === 'danger' ? undefined : 'text-current'}>{children}</AlertDescription>
    </Alert>
  );
}

export function CreatorCard({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <Card className={cn('gap-4 py-5', className)}>
      <CardContent className="flex flex-col gap-4">{children}</CardContent>
    </Card>
  );
}

export function CreatorPanel({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('rounded-lg border border-border bg-muted/40 p-4', className)}>{children}</div>;
}

export function CreatorBadge({
  tone = 'neutral',
  className,
  children,
}: {
  tone?: 'neutral' | 'info' | 'success' | 'warning' | 'danger';
  className?: string;
  children: ReactNode;
}) {
  return <Badge variant={tone} className={className}>{children}</Badge>;
}

const CREATOR_BUTTON_VARIANTS = {
  primary: 'default',
  secondary: 'outline',
  ghost: 'ghost',
  danger: 'destructive',
} as const;

export function CreatorButton({
  variant = 'primary',
  block = false,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: keyof typeof CREATOR_BUTTON_VARIANTS;
  loading?: boolean;
  block?: boolean;
}) {
  return (
    <BusyButton {...rest} variant={CREATOR_BUTTON_VARIANTS[variant]} className={cn(CREATOR_PRESS, block && 'w-full', className)}>
      {children}
    </BusyButton>
  );
}

export function CreatorActionLink({
  to,
  children,
  variant = 'primary',
  disabled = false,
  disabledReason,
  block = false,
  className,
  onClick,
  ariaCurrent,
}: {
  to: string;
  children: ReactNode;
  variant?: keyof typeof CREATOR_BUTTON_VARIANTS;
  disabled?: boolean;
  disabledReason?: string;
  block?: boolean;
  className?: string;
  onClick?: () => void;
  ariaCurrent?: 'page';
}) {
  const mapped = CREATOR_BUTTON_VARIANTS[variant];
  if (disabled) {
    return (
      <span
        aria-disabled="true"
        title={disabledReason}
        className={cn(buttonVariants({ variant: mapped }), block && 'w-full', 'cursor-not-allowed opacity-60', className)}
      >
        {children}
      </span>
    );
  }
  return (
    <Button asChild variant={mapped} className={cn(LINK_PRESS, block && 'w-full', className)}>
      <StateLink to={to} onClick={onClick} ariaCurrent={ariaCurrent}>
        {children}
      </StateLink>
    </Button>
  );
}

export function CreatorSectionTitle({ children }: { children: ReactNode }) {
  return <h2 className="text-body font-bold text-foreground">{children}</h2>;
}

export function CreatorDivider() {
  return <div aria-hidden="true" className="border-t border-border" />;
}

export function CreatorMuted({ children }: { children: ReactNode }) {
  return <p className="text-body-sm text-muted-foreground">{children}</p>;
}

export function CreatorLabel({ htmlFor, children }: { htmlFor?: string; children: ReactNode }) {
  return <Label htmlFor={htmlFor} className="font-bold">{children}</Label>;
}

export function CheckboxField({
  id,
  label,
  checked,
  onChange,
  disabled,
  className,
}: {
  id: string;
  label: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div className={cn('flex min-h-11 items-center gap-3', className)}>
      <Checkbox id={id} checked={checked} disabled={disabled} onCheckedChange={(value) => onChange(value === true)} />
      <Label htmlFor={id} className="inline-flex min-h-11 cursor-pointer items-center font-normal">
        {label}
      </Label>
    </div>
  );
}

function actionTone(danger?: boolean) {
  return danger
    ? 'text-destructive hover:bg-destructive/10 hover:text-destructive'
    : 'text-muted-foreground hover:text-foreground';
}

export function IconActionLink({
  to,
  label,
  icon: Icon,
  danger,
  disabled,
  disabledReason,
  className,
}: {
  to: string;
  label: string;
  icon: ClassIcon;
  danger?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  className?: string;
}) {
  const reasonId = useId();
  if (disabled) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={label}
            aria-disabled="true"
            aria-describedby={disabledReason ? reasonId : undefined}
            className={cn('cursor-not-allowed opacity-50', actionTone(danger), className)}
            onClick={(event) => event.preventDefault()}
          >
            <Icon className="size-4" />
            <span className="sr-only">{label}</span>
            {disabledReason ? <span id={reasonId} className="sr-only">{disabledReason}</span> : null}
          </Button>
        </TooltipTrigger>
        <TooltipContent>{disabledReason ?? label}</TooltipContent>
      </Tooltip>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button asChild variant="ghost" size="icon" aria-label={label} className={cn(LINK_PRESS, actionTone(danger), className)}>
          <StateLink to={to} ariaLabel={label}>
            <Icon className="size-4" />
            <span className="sr-only">{label}</span>
          </StateLink>
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function IconActionButton({
  label,
  icon: Icon,
  onClick,
  disabled,
  disabledReason,
  loading,
  danger,
  className,
}: {
  label: string;
  icon: ClassIcon;
  onClick: () => void;
  disabled?: boolean;
  disabledReason?: string;
  loading?: boolean;
  danger?: boolean;
  className?: string;
}) {
  const reasonId = useId();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <BusyButton
          type="button"
          variant="ghost"
          size="icon"
          aria-label={label}
          aria-disabled={disabled || undefined}
          aria-describedby={disabled && disabledReason ? reasonId : undefined}
          className={cn(CREATOR_PRESS, disabled && 'cursor-not-allowed opacity-50', actionTone(danger), className)}
          onClick={() => { if (!disabled) onClick(); }}
          loading={loading}
        >
          <Icon className="size-4" />
          <span className="sr-only">{label}</span>
          {disabled && disabledReason ? <span id={reasonId} className="sr-only">{disabledReason}</span> : null}
        </BusyButton>
      </TooltipTrigger>
      <TooltipContent>{disabled ? (disabledReason ?? label) : label}</TooltipContent>
    </Tooltip>
  );
}
