-- Perfis configuráveis pela Administração.
--   ve_todos_setores: enxerga e acompanha as tarefas de todos os setores, como
--     um gestor de cada setor (Consulta, aba Urgentes, alerta dos 2 minutos).
--   recebe_qualquer_assunto: aparece para receber tarefa em qualquer setor e
--     assunto, mesmo sem ser do setor ou estar vinculado ao assunto.
ALTER TABLE help001.perfis ADD COLUMN IF NOT EXISTS ve_todos_setores boolean NOT NULL DEFAULT false;
ALTER TABLE help001.perfis ADD COLUMN IF NOT EXISTS recebe_qualquer_assunto boolean NOT NULL DEFAULT false;

-- Perfil coringa pedido: GESTORES GERAL.
INSERT INTO help001.perfis (id, nome, ve_todos_setores, recebe_qualquer_assunto)
SELECT COALESCE(MAX(id), 0) + 1, 'GESTORES GERAL', true, true
  FROM help001.perfis
HAVING NOT EXISTS (SELECT 1 FROM help001.perfis WHERE nome = 'GESTORES GERAL');
