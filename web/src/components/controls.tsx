import { useId } from 'react';
import type { ComponentPropsWithRef, ReactNode } from 'react';

type FieldDetails = {
  label: string;
  helpText?: string;
  error?: string;
};

type FieldAttributes = Pick<
  ComponentPropsWithRef<'input'>,
  'id' | 'aria-describedby' | 'aria-invalid'
> &
  Omit<FieldDetails, 'label'>;

function useField(attributes: FieldAttributes) {
  const generatedId = useId();
  const id = attributes.id ?? generatedId;
  return {
    id,
    'aria-describedby':
      [
        attributes['aria-describedby'],
        attributes.helpText && `${id}-help`,
        attributes.error && `${id}-error`,
      ]
        .filter(Boolean)
        .join(' ') || undefined,
    'aria-invalid': attributes.error ? true : attributes['aria-invalid'],
  };
}

function Field({
  id,
  label,
  helpText,
  error,
  children,
}: FieldDetails & { id: string; children: ReactNode }) {
  return (
    <div className="form-field">
      <label htmlFor={id}>{label}</label>
      {children}
      {helpText && (
        <p id={`${id}-help`} className="field-help">
          {helpText}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="field-error">
          {error}
        </p>
      )}
    </div>
  );
}

type ButtonProps = ComponentPropsWithRef<'button'> & {
  appearance?: 'primary' | 'secondary';
};

export function Button({
  type = 'button',
  appearance = 'primary',
  className = '',
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      type={type}
      className={`button button-${appearance} ${className}`}
    />
  );
}

export function Input({
  label,
  helpText,
  error,
  className = '',
  ...props
}: ComponentPropsWithRef<'input'> & FieldDetails) {
  const field = useField({ ...props, helpText, error });
  return (
    <Field id={field.id} label={label} helpText={helpText} error={error}>
      <input {...props} {...field} className={`field-control ${className}`} />
    </Field>
  );
}

export function Select({
  label,
  helpText,
  error,
  className = '',
  ...props
}: ComponentPropsWithRef<'select'> & FieldDetails) {
  const field = useField({ ...props, helpText, error });
  return (
    <Field id={field.id} label={label} helpText={helpText} error={error}>
      <select {...props} {...field} className={`field-control ${className}`} />
    </Field>
  );
}

export function Textarea({
  label,
  helpText,
  error,
  className = '',
  ...props
}: ComponentPropsWithRef<'textarea'> & FieldDetails) {
  const field = useField({ ...props, helpText, error });
  return (
    <Field id={field.id} label={label} helpText={helpText} error={error}>
      <textarea
        {...props}
        {...field}
        className={`field-control ${className}`}
      />
    </Field>
  );
}
