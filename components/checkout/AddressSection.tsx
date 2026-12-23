'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Loader2, MapPin, Plus, AlertCircle } from 'lucide-react';
import { api } from '@/lib/clientApi';
import { DIAL_BY_COUNTRY, DIAL_CODES, IN_STATES, countryName, normalizeIndianPhone, prettyPhone } from '@/lib/clientFormat';

export interface SavedAddress {
  id: string;
  label: string | null;
  fullName: string;
  phone: string;
  line1: string;
  line2: string | null;
  landmark: string | null;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  isDefault: boolean;
}

export interface PinInfo {
  serviceable: boolean | null;
  codAvailable: boolean | null;
  etd: string | null;
}

export interface AddressValue {
  /** true when everything the server needs is present and looks valid */
  ready: boolean;
  /** set when a saved address is chosen */
  addressId: string | null;
  /** set when a new address is typed in */
  shipping: { name: string; phone: string; address: string; city: string; state: string; pincode: string; country: string } | null;
  save: boolean;
  country: string;
  /** +91XXXXXXXXXX for Indian addresses (used for the COD mobile check), else null */
  phoneE164: string | null;
  pinInfo: PinInfo | null;
  problem: string | null;
}

interface Props {
  isIndia: boolean;
  countries: string[];
  defaultName: string;
  showErrors: boolean;
  disabled?: boolean;
  onChange: (v: AddressValue) => void;
}

const inputCls = 'w-full border border-black/20 p-2.5 text-sm sm:text-xs font-sans focus:outline-none focus:border-black bg-white disabled:bg-neutral-50';
const labelCls = 'block text-[10px] font-mono uppercase text-neutral-600 mb-1 font-semibold';

function Field({ htmlFor, label, error, children }: { htmlFor?: string; label: string; error?: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={htmlFor} className={labelCls}>{label}</label>
      {children}
      {error ? <p className="mt-1 text-[11px] font-mono text-red-600">{error}</p> : null}
    </div>
  );
}

export default function AddressSection({ isIndia, countries, defaultName, showErrors, disabled, onChange }: Props) {
  const [saved, setSaved] = useState<SavedAddress[] | null>(null);
  const [choice, setChoice] = useState<string>('new'); // saved address id, or 'new'
  const [save, setSave] = useState(true);
  const [form, setForm] = useState({ name: defaultName, phone: '', dial: '+1', line1: '', city: '', state: '', pin: '', country: countries.find((c) => c !== 'IN') || 'US' });
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [pinInfo, setPinInfo] = useState<PinInfo | null>(null);
  const [pinBusy, setPinBusy] = useState(false);
  const autoCity = useRef(true); // true while city/state may still be overwritten by the PIN look-up
  const autoState = useRef(true);
  const lastPin = useRef('');
  const cb = useRef(onChange);
  useEffect(() => {
    cb.current = onChange;
  }, [onChange]);

  // saved addresses of this customer for THIS store
  useEffect(() => {
    let alive = true;
    api<{ addresses: SavedAddress[] }>('/api/account/addresses')
      .then((r) => {
        if (!alive) return;
        const list = Array.isArray(r.addresses) ? r.addresses : [];
        setSaved(list);
        if (list.length > 0) setChoice(list.find((a) => a.isDefault)?.id || list[0].id);
      })
      .catch(() => alive && setSaved([]));
    return () => {
      alive = false;
    };
  }, []);

  // prefill the name once the account name is known
  useEffect(() => {
    setForm((f) => (f.name ? f : { ...f, name: defaultName }));
  }, [defaultName]);

  const chosen = choice !== 'new' ? saved?.find((a) => a.id === choice) || null : null;
  const pinToCheck = isIndia ? (chosen ? chosen.postalCode : form.pin) : '';

  // PIN -> city/state + serviceability (India only)
  useEffect(() => {
    if (!isIndia) return;
    if (!/^[1-9][0-9]{5}$/.test(pinToCheck)) {
      setPinInfo(null);
      lastPin.current = '';
      return;
    }
    if (lastPin.current === pinToCheck) return;
    lastPin.current = pinToCheck;
    let alive = true;
    setPinBusy(true);
    api<{ city: string | null; state: string | null; serviceable: boolean | null; codAvailable: boolean | null; etd: string | null }>(`/api/pincode/${pinToCheck}`)
      .then((r) => {
        if (!alive) return;
        setPinInfo({ serviceable: r.serviceable, codAvailable: r.codAvailable, etd: r.etd });
        if (!chosen) {
          setForm((f) => ({
            ...f,
            city: autoCity.current && r.city ? r.city : f.city,
            state: autoState.current && r.state ? r.state : f.state,
          }));
        }
      })
      .catch(() => alive && setPinInfo(null)) // a failed look-up never blocks checkout; the server re-checks
      .finally(() => alive && setPinBusy(false));
    return () => {
      alive = false;
    };
  }, [isIndia, pinToCheck]); // eslint-disable-line react-hooks/exhaustive-deps

  const errors = useMemo(() => {
    const e: Record<string, string> = {};
    if (form.name.trim().length < 2) e.name = 'Enter your full name.';
    if (isIndia) {
      if (!normalizeIndianPhone(form.phone)) e.phone = 'Enter a valid 10 digit mobile number.';
    } else {
      const d = form.phone.replace(/\D/g, '');
      if (d.length < 6 || (form.dial + d).replace(/\D/g, '').length > 15) e.phone = 'Enter a valid phone number.';
    }
    if (form.line1.trim().length < 5) e.line1 = 'Enter your full street address (at least 5 characters).';
    if (form.city.trim().length < 2) e.city = 'Enter your city.';
    if (isIndia && !form.state) e.state = 'Choose your state.';
    if (isIndia ? !/^[1-9][0-9]{5}$/.test(form.pin) : !/^[A-Za-z0-9 -]{3,12}$/.test(form.pin.trim())) e.pin = isIndia ? 'Enter a valid 6 digit PIN code.' : 'Enter a valid postal code.';
    if (!isIndia && !form.country) e.country = 'Choose your country.';
    return e;
  }, [form, isIndia]);

  const value: AddressValue = useMemo(() => {
    if (chosen) {
      return {
        ready: pinInfo?.serviceable !== false,
        addressId: chosen.id,
        shipping: null,
        save: false,
        country: chosen.country,
        phoneE164: isIndia ? normalizeIndianPhone(chosen.phone) : null,
        pinInfo,
        problem: pinInfo?.serviceable === false ? 'We cannot deliver to this PIN code yet. Please choose another address.' : null,
      };
    }
    const first = Object.values(errors)[0] || null;
    const digits = form.phone.replace(/\D/g, '');
    const phone = isIndia ? normalizeIndianPhone(form.phone) : `${form.dial}${digits}`;
    const blocked = isIndia && pinInfo?.serviceable === false;
    return {
      ready: !first && !blocked,
      addressId: null,
      shipping: {
        name: form.name.trim(),
        phone: phone || '',
        address: form.line1.trim(),
        city: form.city.trim(),
        state: isIndia ? form.state : form.state.trim(),
        pincode: isIndia ? form.pin : form.pin.trim(),
        country: isIndia ? 'IN' : form.country,
      },
      save,
      country: isIndia ? 'IN' : form.country,
      phoneE164: isIndia ? phone : null,
      pinInfo,
      problem: blocked ? 'We cannot deliver to this PIN code yet.' : first,
    };
  }, [chosen, errors, form, isIndia, pinInfo, save]);

  useEffect(() => {
    cb.current(value);
  }, [value]);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const v = e.target.value;
    if (k === 'city') autoCity.current = false;
    if (k === 'state') autoState.current = false;
    if (k === 'pin') {
      autoCity.current = true; // a new PIN may refresh what was auto-filled before
      autoState.current = true;
      const clean = isIndia ? v.replace(/\D/g, '').slice(0, 6) : v.slice(0, 12);
      return setForm((f) => ({ ...f, pin: clean }));
    }
    if (k === 'country') {
      return setForm((f) => ({ ...f, country: v, dial: DIAL_BY_COUNTRY[v] || f.dial }));
    }
    setForm((f) => ({ ...f, [k]: v }));
  };
  const blur = (k: string) => () => setTouched((t) => ({ ...t, [k]: true }));
  const err = (k: string) => (showErrors || touched[k] ? errors[k] : undefined);

  if (saved === null) {
    return (
      <div className="flex items-center gap-2 text-xs font-mono text-neutral-500 py-4">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading your addresses...
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {saved.length > 0 && (
        <div className="space-y-2" role="radiogroup" aria-label="Delivery address">
          {saved.map((a) => (
            <label key={a.id} className={`flex gap-3 border p-3 cursor-pointer ${choice === a.id ? 'border-black bg-neutral-50' : 'border-black/20'}`}>
              <input type="radio" name="addr" className="mt-1" checked={choice === a.id} onChange={() => setChoice(a.id)} disabled={disabled} />
              <span className="text-xs font-sans leading-relaxed">
                <span className="font-bold block">
                  {a.fullName}
                  {a.label ? <span className="ml-2 text-[10px] font-mono uppercase text-neutral-500">{a.label}</span> : null}
                  {a.isDefault ? <span className="ml-2 text-[10px] font-mono uppercase text-emerald-700">Default</span> : null}
                </span>
                <span className="block text-neutral-600">
                  {[a.line1, a.line2, a.landmark ? `Near ${a.landmark}` : ''].filter(Boolean).join(', ')}
                </span>
                <span className="block text-neutral-600">
                  {a.city}, {a.state} {a.postalCode}
                  {a.country !== 'IN' ? `, ${countryName(a.country)}` : ''}
                </span>
                <span className="block text-neutral-500 font-mono text-[11px]">{prettyPhone(a.phone)}</span>
              </span>
            </label>
          ))}
          <label className={`flex items-center gap-2 border p-3 cursor-pointer text-xs font-mono ${choice === 'new' ? 'border-black bg-neutral-50' : 'border-black/20'}`}>
            <input type="radio" name="addr" checked={choice === 'new'} onChange={() => setChoice('new')} disabled={disabled} />
            <Plus className="w-3.5 h-3.5" /> Deliver to a new address
          </label>
        </div>
      )}

      {chosen && isIndia && (
        <PinHint pin={chosen.postalCode} info={pinInfo} busy={pinBusy} />
      )}

      {!chosen && (
        <div className="space-y-4">
          <Field htmlFor="addr-name" label="Full name *" error={err('name')}>
            <input id="addr-name" className={inputCls} name="name" autoComplete="name" value={form.name} onChange={set('name')} onBlur={blur('name')} maxLength={80} placeholder="Rahul Sharma" disabled={disabled} />
          </Field>

          <Field htmlFor="addr-phone" label="Mobile number *" error={err('phone')}>
            <div className="flex gap-2">
              {isIndia ? (
                <span className="border border-black/20 bg-neutral-50 px-3 py-2.5 text-xs font-mono flex items-center">+91</span>
              ) : (
                <select value={form.dial} onChange={set('dial')} aria-label="Country dial code" className="border border-black/20 bg-neutral-50 p-2.5 text-xs font-mono focus:outline-none focus:border-black" disabled={disabled}>
                  {DIAL_CODES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              )}
              <input id="addr-phone" className={`${inputCls} flex-1`} name="tel" type="tel" inputMode="tel" autoComplete="tel-national" value={form.phone} onChange={set('phone')} onBlur={blur('phone')} maxLength={16} placeholder={isIndia ? '98765 43210' : 'Phone number'} disabled={disabled} />
            </div>
          </Field>

          {!isIndia && (
            <Field htmlFor="addr-country" label="Country *" error={err('country')}>
              <select id="addr-country" className={inputCls} name="country" autoComplete="country" value={form.country} onChange={set('country')} onBlur={blur('country')} disabled={disabled}>
                {countries.filter((c) => c !== 'IN').map((c) => (
                  <option key={c} value={c}>
                    {countryName(c)}
                  </option>
                ))}
              </select>
            </Field>
          )}

          <Field htmlFor="addr-line1" label="Street address *" error={err('line1')}>
            <input id="addr-line1" className={inputCls} name="address" autoComplete="street-address" value={form.line1} onChange={set('line1')} onBlur={blur('line1')} maxLength={250} placeholder="House / flat no., building, street, landmark" disabled={disabled} />
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field htmlFor="addr-pin" label={isIndia ? 'PIN code *' : 'Postal code *'} error={err('pin')}>
              <input id="addr-pin" className={inputCls} name="postal-code" autoComplete="postal-code" inputMode={isIndia ? 'numeric' : 'text'} value={form.pin} onChange={set('pin')} onBlur={blur('pin')} maxLength={isIndia ? 6 : 12} placeholder={isIndia ? '208001' : 'Postal code'} disabled={disabled} />
            </Field>
            <Field htmlFor="addr-city" label="City *" error={err('city')}>
              <input id="addr-city" className={inputCls} name="city" autoComplete="address-level2" value={form.city} onChange={set('city')} onBlur={blur('city')} maxLength={60} placeholder={isIndia ? 'Kanpur' : 'City'} disabled={disabled} />
            </Field>
          </div>

          <Field htmlFor="addr-state" label={isIndia ? 'State *' : 'State / province'} error={err('state')}>
            {isIndia ? (
              <select id="addr-state" className={inputCls} name="state" autoComplete="address-level1" value={form.state} onChange={set('state')} onBlur={blur('state')} disabled={disabled}>
                <option value="">Select state</option>
                {IN_STATES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            ) : (
              <input id="addr-state" className={inputCls} name="state" autoComplete="address-level1" value={form.state} onChange={set('state')} maxLength={60} placeholder="State / province" disabled={disabled} />
            )}
          </Field>

          {isIndia && <PinHint pin={form.pin} info={pinInfo} busy={pinBusy} />}

          <label className="flex items-center gap-2 text-[11px] font-mono text-neutral-600 cursor-pointer">
            <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} disabled={disabled} />
            Save this address for next time
          </label>
        </div>
      )}
    </div>
  );
}

function PinHint({ pin, info, busy }: { pin: string; info: PinInfo | null; busy: boolean }) {
  if (!/^[1-9][0-9]{5}$/.test(pin)) return null;
  if (busy) {
    return (
      <p className="text-[11px] font-mono text-neutral-500 flex items-center gap-1.5">
        <Loader2 className="w-3 h-3 animate-spin" /> Checking delivery to {pin}...
      </p>
    );
  }
  if (!info) return null;
  if (info.serviceable === false) {
    return (
      <p role="alert" className="text-[11px] font-mono text-red-600 flex items-center gap-1.5">
        <AlertCircle className="w-3.5 h-3.5 shrink-0" /> We cannot deliver to {pin} yet. Please use another address.
      </p>
    );
  }
  return (
    <p className="text-[11px] font-mono text-emerald-700 flex items-center gap-1.5">
      {info.serviceable ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <MapPin className="w-3.5 h-3.5 shrink-0" />}
      <span>
        {info.serviceable ? `We deliver to ${pin}` : `Delivery to ${pin} will be confirmed at checkout`}
        {info.etd ? ` - estimated by ${info.etd}` : ''}
        {info.codAvailable === false ? '. Cash on Delivery is not available here.' : ''}
      </span>
    </p>
  );
}
