-- Aviso 5 minutos antes da reunião (services/lembrete-reuniao.js).
-- Guarda para qual horário o aviso já foi enviado: se a reunião mudar de
-- horário, o valor fica diferente de inicio_em e o aviso sai de novo.
ALTER TABLE help001.reunioes ADD COLUMN IF NOT EXISTS lembrete_inicio_em timestamptz;
CREATE INDEX IF NOT EXISTS reunioes_agendadas_inicio
  ON help001.reunioes (inicio_em) WHERE status = 'AGENDADA';
