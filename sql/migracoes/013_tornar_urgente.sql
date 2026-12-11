-- "Tornar urgente" numa tarefa já criada (POST /api/tarefas/:id/urgente).
-- Guarda quando ela virou urgente: os prazos da urgência (alerta ao gestor
-- em 2 min, 5 min para resolver depois de abrir) contam a partir daqui, e
-- não de quando a tarefa foi atribuída lá atrás.
ALTER TABLE help001.tarefas ADD COLUMN IF NOT EXISTS urgente_desde timestamptz;
