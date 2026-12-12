import { createRef, useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { Button, Input, Select, Textarea } from '../src/components/controls';

const fields = [
  { Component: Input, role: 'textbox' },
  { Component: Select, role: 'combobox' },
  { Component: Textarea, role: 'textbox' },
] as const;

for (const { Component, role } of fields) {
  test(`${Component.name}: labels, explicit/stable unique IDs and native attributes`, () => {
    const { rerender } = render(
      <>
        <Component label="First" id="explicit" required disabled name="first" />
        <Component label="Second" defaultValue="" />
        <Component label="Third" />
      </>,
    );
    const first = screen.getByRole(role, { name: 'First' });
    expect(screen.getByLabelText('First')).toBe(first);
    expect(first).toHaveAttribute('id', 'explicit');
    expect(first).toHaveAttribute('name', 'first');
    expect(first).toBeRequired();
    expect(first).toBeDisabled();
    const secondId = screen.getByLabelText('Second').id;
    expect(secondId).not.toBe('');
    expect(screen.getByLabelText('Third').id).not.toBe(secondId);
    rerender(
      <>
        <Component label="First" id="explicit" />
        <Component label="Second" defaultValue="" />
        <Component label="Third" />
      </>,
    );
    expect(screen.getByLabelText('Second').id).toBe(secondId);
    expect(screen.getByLabelText('First')).not.toBeRequired();
    expect(screen.getByLabelText('First')).not.toBeDisabled();
  });

  test(`${Component.name}: descriptions, errors and error removal`, () => {
    const { rerender } = render(
      <>
        <p id="external">External description</p>
        <p id="additional">Additional description</p>
        <Component
          label="Field"
          helpText="Helpful text"
          error="Fix this value"
          aria-describedby="external additional"
          aria-invalid={false}
        />
      </>,
    );
    const control = screen.getByRole(role, { name: 'Field' });
    expect(control).toHaveAccessibleDescription(
      'External description Additional description Helpful text Fix this value',
    );
    expect(control).toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(control.getAttribute('aria-describedby')?.split(' ')).toEqual([
      'external',
      'additional',
      screen.getByText('Helpful text').id,
      screen.getByText('Fix this value').id,
    ]);
    rerender(
      <>
        <p id="external">External description</p>
        <p id="additional">Additional description</p>
        <Component
          label="Field"
          helpText="Helpful text"
          aria-describedby="external additional"
        />
      </>,
    );
    expect(control).not.toHaveAttribute('aria-invalid');
    expect(control).toHaveAccessibleDescription(
      'External description Additional description Helpful text',
    );
    expect(screen.queryByText('Fix this value')).not.toBeInTheDocument();
    rerender(<Component label="Field" aria-invalid="grammar" />);
    expect(screen.getByLabelText('Field')).toHaveAttribute(
      'aria-invalid',
      'grammar',
    );
    expect(screen.getByLabelText('Field')).not.toHaveAttribute(
      'aria-describedby',
    );
  });
}

test('native refs reach all four elements, including callback refs', () => {
  const button = createRef<HTMLButtonElement>();
  const input = createRef<HTMLInputElement>();
  const select = createRef<HTMLSelectElement>();
  const textarea = vi.fn();
  render(
    <>
      <Button ref={button}>Action</Button>
      <Input label="Input" ref={input} />
      <Select label="Select" ref={select} />
      <Textarea label="Textarea" ref={textarea} />
    </>,
  );
  expect(button.current).toBe(screen.getByRole('button', { name: 'Action' }));
  expect(input.current).toBe(screen.getByLabelText('Input'));
  expect(select.current).toBe(screen.getByLabelText('Select'));
  expect(textarea).toHaveBeenCalledWith(screen.getByLabelText('Textarea'));
  input.current?.focus();
  expect(screen.getByLabelText('Input')).toHaveFocus();
});

test('controlled input, select and textarea changes preserve raw values', () => {
  const changes = vi.fn();
  function Controlled() {
    const [number, setNumber] = useState('2');
    const [mode, setMode] = useState('a');
    const [notes, setNotes] = useState('');
    return (
      <>
        <Input
          label="Number"
          type="number"
          min={1}
          max={10}
          step={0.5}
          value={number}
          onChange={(event) => {
            changes(event.target.value);
            setNumber(event.target.value);
          }}
        />
        <Select
          label="Mode"
          value={mode}
          onChange={(event) => setMode(event.target.value)}
        >
          <option value="a">A</option>
          <option value="b">B</option>
        </Select>
        <Textarea
          label="Notes"
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
        />
      </>
    );
  }
  render(<Controlled />);
  const number = screen.getByRole('spinbutton', { name: 'Number' });
  expect(number).toHaveAttribute('min', '1');
  expect(number).toHaveAttribute('max', '10');
  expect(number).toHaveAttribute('step', '0.5');
  for (const value of ['', '-3', '1.5', '99']) {
    fireEvent.change(number, { target: { value } });
    expect(changes).toHaveBeenLastCalledWith(value);
    expect((number as HTMLInputElement).value).toBe(value);
  }
  fireEvent.change(screen.getByLabelText('Mode'), { target: { value: 'b' } });
  expect(screen.getByLabelText('Mode')).toHaveValue('b');
  fireEvent.change(screen.getByLabelText('Notes'), {
    target: { value: 'Line one\nLine two' },
  });
  expect(screen.getByLabelText('Notes')).toHaveValue('Line one\nLine two');
});

test('uncontrolled fields and native event handlers remain usable', () => {
  const blur = vi.fn();
  render(
    <>
      <Input label="Name" defaultValue="Initial" onBlur={blur} />
      <Select label="Mode" defaultValue="b">
        <option value="a">A</option>
        <option value="b">B</option>
      </Select>
      <Textarea label="Notes" defaultValue="Initial notes" />
    </>,
  );
  expect(screen.getByLabelText('Name')).toHaveValue('Initial');
  expect(screen.getByLabelText('Mode')).toHaveValue('b');
  expect(screen.getByLabelText('Notes')).toHaveValue('Initial notes');
  fireEvent.change(screen.getByLabelText('Name'), {
    target: { value: 'Changed' },
  });
  fireEvent.blur(screen.getByLabelText('Name'));
  expect(screen.getByLabelText('Name')).toHaveValue('Changed');
  expect(blur).toHaveBeenCalledOnce();
});

test('button defaults to button, supports submit/reset, disabled and native click handlers', () => {
  const submit = vi.fn((event) => event.preventDefault());
  const click = vi.fn();
  render(
    <form onSubmit={submit}>
      <Button onClick={click}>Action</Button>
      <Button type="submit">Submit</Button>
      <Button type="reset" appearance="secondary">
        Reset
      </Button>
      <Button disabled onClick={click}>
        Unavailable
      </Button>
    </form>,
  );
  expect(screen.getByRole('button', { name: 'Action' })).toHaveAttribute(
    'type',
    'button',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Action' }));
  expect(click).toHaveBeenCalledOnce();
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
  expect(submit).toHaveBeenCalledOnce();
  expect(screen.getByRole('button', { name: 'Reset' })).toHaveAttribute(
    'type',
    'reset',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Unavailable' }));
  expect(click).toHaveBeenCalledOnce();
  expect(screen.getByRole('button', { name: 'Unavailable' })).toBeDisabled();
});
