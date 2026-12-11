-- Anexos passam a ser abertos por um código aleatório (letras e números),
-- e não pelo número sequencial: /api/anexos/Xk3v9QpL2... em vez de /api/anexos/28.
-- A permissão (quem pode ver a tarefa) continua sendo conferida.
ALTER TABLE help001.tarefa_arquivos ADD COLUMN IF NOT EXISTS codigo varchar(40);

UPDATE help001.tarefa_arquivos
   -- 18 bytes aleatórios em base64 = 24 letras e números (igual aos novos).
   SET codigo = translate(encode(
         decode(md5(random()::text || clock_timestamp()::text || id::text), 'hex') ||
         decode(substr(md5(random()::text || id::text || clock_timestamp()::text), 1, 4), 'hex'),
         'base64'), '+/', '-_')
 WHERE codigo IS NULL;

ALTER TABLE help001.tarefa_arquivos ALTER COLUMN codigo SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS tarefa_arquivos_codigo ON help001.tarefa_arquivos (codigo);
