-- Checklists com nome: cada item pode pertencer a um grupo (ex.: "Checklist Erick").
-- Itens sem grupo continuam aparecendo como "Checklist", como antes.
ALTER TABLE help001.tarefa_checklist ADD COLUMN IF NOT EXISTS grupo varchar(80);
ALTER TABLE help001.tarefa_checklist DROP CONSTRAINT IF EXISTS tarefa_checklist_grupo_check;
ALTER TABLE help001.tarefa_checklist
  ADD CONSTRAINT tarefa_checklist_grupo_check CHECK (grupo IS NULL OR btrim(grupo) <> '');
