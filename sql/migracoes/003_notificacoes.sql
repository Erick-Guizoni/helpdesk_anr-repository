-- Sino de notificações: a lista mostra lidas e não lidas, mais recentes primeiro.
-- O índice parcial notificacoes_nao_lidas continua servindo para a contagem.
CREATE INDEX IF NOT EXISTS notificacoes_usuario_recentes
    ON help001.notificacoes (usuario_id, criado_em DESC);
