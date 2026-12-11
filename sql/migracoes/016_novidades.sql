-- Painel "Novidades": depois de uma manutenção concluída que tenha descrição,
-- cada usuário vê uma vez o que mudou. Guarda a última manutenção já vista.
ALTER TABLE help001.usuarios
  ADD COLUMN IF NOT EXISTS novidades_vista_id bigint;
