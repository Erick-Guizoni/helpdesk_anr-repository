-- Um usuário pode ter mais de um perfil.
-- usuarios.perfil_id continua sendo o perfil principal; os outros ficam aqui.
CREATE TABLE IF NOT EXISTS help001.usuario_perfis (
  usuario_id bigint  NOT NULL REFERENCES help001.usuarios(id) ON DELETE CASCADE,
  perfil_id  integer NOT NULL REFERENCES help001.perfis(id),
  PRIMARY KEY (usuario_id, perfil_id)
);

-- O que cada usuário pode, somando todos os perfis dele.
CREATE OR REPLACE VIEW help001.usuario_acesso AS
SELECT u.id AS usuario_id,
       bool_or(p.id = 1)                 AS eh_admin,
       bool_or(p.id = 2)                 AS eh_gestor,
       bool_or(p.ve_todos_setores)        AS ve_todos_setores,
       bool_or(p.recebe_qualquer_assunto) AS recebe_qualquer_assunto,
       array_agg(p.id ORDER BY p.id)      AS perfis
  FROM help001.usuarios u
  JOIN help001.perfis p
    ON p.id = u.perfil_id
    OR p.id IN (SELECT up.perfil_id FROM help001.usuario_perfis up WHERE up.usuario_id = u.id)
 GROUP BY u.id;
