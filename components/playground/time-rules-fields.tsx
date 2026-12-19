"use client";
import { useState } from "react";

/**
 * Campos de tolerancia y aviso previo con valores rápidos (un toque en tablet) y la cifra exacta editable.
 * Los valores iniciales llegan del servidor (los guardados del establecimiento); aquí no hay cifras fijas de negocio.
 */
const GRACE_PRESETS = [0, 5, 10, 15, 20];
const WARN_PRESETS = [3, 5, 10, 15];

function NumberChoice({ name, label, hint, value, setValue, presets, min, max, unit }: { name: string; label: string; hint: string; value: string; setValue: (v: string) => void; presets: number[]; min: number; max: number; unit: string }) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{label}</legend>
      <div className="flex flex-wrap items-center gap-2">
        {presets.map((n) => (
          <button key={n} type="button" onClick={() => setValue(String(n))} aria-pressed={value === String(n)}
            className={`min-h-11 min-w-11 rounded-md border px-3 text-sm font-medium ${value === String(n) ? "border-primary bg-primary/10" : "border-input"}`} data-testid={`${name}-preset-${n}`}>{n === 0 ? "Sin" : n}</button>
        ))}
        <label className="flex items-center gap-2 text-sm text-muted-foreground">Otro valor:
          <input name={name} type="number" inputMode="numeric" min={min} max={max} step={1} required value={value} onChange={(e) => setValue(e.target.value)}
            className="h-11 w-24 rounded-md border border-input bg-background px-3 text-sm text-foreground" data-testid={`${name}-input`} />
        </label>
        <span className="text-sm text-muted-foreground">{unit}</span>
      </div>
      <p className="text-xs text-muted-foreground">{hint}</p>
    </fieldset>
  );
}

export function TimeRulesFields({ warningMinutes, graceMinutes }: { warningMinutes: number; graceMinutes: number }) {
  const [warn, setWarn] = useState(String(warningMinutes));
  const [grace, setGrace] = useState(String(graceMinutes));
  return (
    <>
      <NumberChoice name="graceMinutes" label="Tolerancia al terminar el tiempo" hint="Minutos pasados del tiempo contratado que NO se cobran. «Sin» = se cobra desde el primer minuto." value={grace} setValue={setGrace} presets={GRACE_PRESETS} min={0} max={60} unit="min" />
      <NumberChoice name="warningMinutes" label="Aviso previo (alerta en pantalla y sonido)" hint="Cuántos minutos antes de terminar avisa «Por vencer». Después avisa al cumplirse el tiempo y al exceder la tolerancia." value={warn} setValue={setWarn} presets={WARN_PRESETS} min={1} max={60} unit="min antes" />
    </>
  );
}
