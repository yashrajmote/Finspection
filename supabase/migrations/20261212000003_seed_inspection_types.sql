-- Default inspection rules. All editable later in Settings → Inspection types.
insert into public.inspection_types
  (code, name, description, applies_to, location_kinds, frequency_months, anchor_month, duration_minutes, lead_days, sort_order)
values
  ('EXT_MONTHLY', 'Fire extinguisher monthly check',
   'Check pressure gauge is in the green, pin and seal intact, no damage. Shake/invert to loosen the powder. Initial and date the tag.',
   array['fire_extinguisher']::public.device_category[], null, 1, 1, null, 7, 10),

  ('SA_COMMON_MONTHLY', 'Smoke alarm beep test – hallways & common areas',
   'Press the test button on each alarm and confirm it sounds loudly.',
   array['smoke_alarm']::public.device_category[], array['hallway', 'common_area', 'stairwell', 'service_room', 'other']::public.location_kind[],
   1, 1, null, 7, 20),

  ('SA_UNIT_SEMI', 'In-suite smoke alarm test',
   'Enter each unit (with notice), press the test button and confirm it sounds. Log units you could not access as "Not accessible".',
   array['smoke_alarm']::public.device_category[], array['unit']::public.location_kind[], 6, 1, null, 30, 30),

  ('EXIT_MONTHLY', 'Exit sign 30-minute test',
   'Turn off the breaker feeding the exit signs for 30 minutes and confirm every sign stays lit. Press the test button on each sign. Restore the breaker.',
   array['exit_sign']::public.device_category[], null, 1, 1, 30, 7, 40),

  ('EXIT_LONG', 'Exit sign 90-minute test',
   'Turn off the breaker for 90 minutes and confirm every exit sign stays lit for the full duration. Restore the breaker.',
   array['exit_sign']::public.device_category[], null, 6, 1, 90, 30, 50),

  ('EL_MONTHLY', 'Emergency light push-button test',
   'Press the test button on each emergency light and confirm both heads light up.',
   array['emergency_light']::public.device_category[], null, 1, 1, null, 7, 60);
