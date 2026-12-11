-- Manutenções programadas (aba "Manutenções", só administradores).
-- Durante o período (inicio_em até fim_em, ou até encerrada_em se o
-- administrador encerrar antes) o sistema fica indisponível para quem não é
-- administrador. Fica também como histórico de melhorias.
CREATE TABLE IF NOT EXISTS help001.manutencoes (
  id            bigserial PRIMARY KEY,
  titulo        varchar(150) NOT NULL,
  descricao     text NOT NULL DEFAULT '',
  inicio_em     timestamptz NOT NULL,
  fim_em        timestamptz NOT NULL,
  criado_por    bigint NOT NULL REFERENCES help001.usuarios(id),
  criado_em     timestamptz NOT NULL DEFAULT now(),
  cancelada_em  timestamptz,
  cancelada_por bigint REFERENCES help001.usuarios(id),
  encerrada_em  timestamptz,
  encerrada_por bigint REFERENCES help001.usuarios(id),
  -- Aviso "começa em 15 minutos" já enviado (para este horário de início).
  aviso_antes_inicio timestamptz,
  CONSTRAINT manutencao_periodo_valido CHECK (fim_em > inicio_em)
);
CREATE INDEX IF NOT EXISTS manutencoes_periodo
  ON help001.manutencoes (inicio_em, fim_em) WHERE cancelada_em IS NULL;
