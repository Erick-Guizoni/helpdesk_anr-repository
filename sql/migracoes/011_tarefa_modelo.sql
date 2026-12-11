-- Tarefa modelo: processo salvo (ex.: formatação de computador) com passo a
-- passo na descrição e no checklist. Recebe número como as outras, mas não
-- entra em quadro, caixa de entrada, contadores nem alertas; serve de base
-- para criar tarefas reais ("Usar modelo").
ALTER TABLE help001.tarefas ADD COLUMN IF NOT EXISTS eh_modelo boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS tarefas_modelos ON help001.tarefas (id) WHERE eh_modelo;
