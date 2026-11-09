-- Quem criou cada item do checklist: só essa pessoa pode excluí-lo.
ALTER TABLE help001.tarefa_checklist
  ADD COLUMN IF NOT EXISTS criado_por bigint REFERENCES help001.usuarios(id);

-- Itens que já existem: quem adicionou pelo detalhe aparece no histórico;
-- os demais vieram na criação da tarefa (autor = quem criou a tarefa).
UPDATE help001.tarefa_checklist c
   SET criado_por = h.autor_id
  FROM help001.tarefa_historico h
 WHERE c.criado_por IS NULL
   AND h.tarefa_id = c.tarefa_id
   AND h.acao = 'CHECKLIST_ADICIONADO'
   AND h.autor_id IS NOT NULL
   AND (h.detalhes = 'Adicionou o item: ' || c.texto
        OR h.detalhes = 'Adicionou o item "' || c.texto || '" em ' || c.grupo);

UPDATE help001.tarefa_checklist c
   SET criado_por = t.criador_id
  FROM help001.tarefas t
 WHERE c.criado_por IS NULL
   AND t.id = c.tarefa_id;
