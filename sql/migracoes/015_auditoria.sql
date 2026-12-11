-- Auditoria (Administração > Auditoria, só administradores).
-- Guarda quem fez o quê nas telas de administração (usuários, empresas,
-- setores, perfis, manutenções), os logins e as tentativas de login que
-- falharam. Senhas nunca são gravadas.
CREATE TABLE IF NOT EXISTS help001.auditoria (
  id         bigserial PRIMARY KEY,
  criado_em  timestamptz NOT NULL DEFAULT now(),
  usuario_id bigint REFERENCES help001.usuarios(id),
  acao       varchar(80) NOT NULL,
  alvo_tipo  varchar(30),
  alvo_id    bigint,
  alvo_nome  varchar(200),
  detalhe    jsonb,
  ip         varchar(64)
);
CREATE INDEX IF NOT EXISTS auditoria_criado_em ON help001.auditoria (criado_em DESC);
CREATE INDEX IF NOT EXISTS auditoria_usuario ON help001.auditoria (usuario_id, criado_em DESC);
