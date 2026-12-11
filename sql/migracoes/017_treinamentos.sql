-- Treinamentos (aba no topo): central de vídeos, PDFs, slides e imagens.
-- Gestores e administradores publicam; todos assistem. O arquivo fica em
-- server/uploads/treinamentos/ com nome aleatório e abre por um código.
CREATE TABLE IF NOT EXISTS help001.treinamentos (
  id              bigserial PRIMARY KEY,
  titulo          varchar(150) NOT NULL,
  descricao       text NOT NULL DEFAULT '',
  categoria       varchar(60) NOT NULL DEFAULT 'Geral',
  -- video | pdf | slides (pptx/ppt/odp, só baixar) | imagem
  tipo            varchar(10) CHECK (tipo IN ('video', 'pdf', 'slides', 'imagem')),
  nome_original   varchar(255),
  caminho_privado varchar(300),
  mime            varchar(100),
  tamanho_bytes   bigint,
  duracao_seg     integer,          -- vídeo: duração (lida pelo navegador no envio)
  paginas         integer,          -- PDF: número de páginas
  codigo          varchar(40) UNIQUE,
  capa_caminho    varchar(300),
  capa_mime       varchar(100),
  capa_codigo     varchar(40) UNIQUE,
  criado_por      bigint REFERENCES help001.usuarios(id),
  criado_em       timestamptz NOT NULL DEFAULT now(),
  atualizado_em   timestamptz,
  removido_em     timestamptz,
  removido_por    bigint REFERENCES help001.usuarios(id)
);
CREATE INDEX IF NOT EXISTS treinamentos_ativos
  ON help001.treinamentos (criado_em DESC) WHERE removido_em IS NULL;

-- Quem já abriu cada treinamento ("Visto" e "N pessoas viram").
CREATE TABLE IF NOT EXISTS help001.treinamento_vistos (
  treinamento_id bigint NOT NULL REFERENCES help001.treinamentos(id) ON DELETE CASCADE,
  usuario_id     bigint NOT NULL REFERENCES help001.usuarios(id),
  primeira_em    timestamptz NOT NULL DEFAULT now(),
  ultima_em      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (treinamento_id, usuario_id)
);
