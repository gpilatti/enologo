-- Queries de acompanhamento do piloto. Correr com:
--   npx wrangler d1 execute enologo --remote --file=queries.sql
-- ou copiar uma de cada vez para a consola D1 no dashboard da Cloudflare.

-- 1. Resumo do mês: análises, dispositivos, custo e taxa de sucesso
SELECT month,
       COUNT(*)                                          AS analises,
       COUNT(DISTINCT device)                            AS dispositivos,
       ROUND(SUM(cost_usd), 2)                           AS custo_usd,
       ROUND(AVG(cost_usd), 3)                           AS custo_medio_usd,
       ROUND(100.0 * SUM(status = 'completed') / COUNT(*), 1) AS pct_sucesso,
       ROUND(AVG(searches), 1)                           AS pesquisas_media
FROM analyses
GROUP BY month
ORDER BY month DESC;

-- 2. Resumo semanal de uso (aberturas, instalação, análises, erros, feedback)
SELECT strftime('%Y-W%W', ts) AS semana,
       SUM(name = 'app_open')                                    AS aberturas,
       COUNT(DISTINCT CASE WHEN name = 'app_open' THEN device END) AS dispositivos_ativos,
       SUM(name = 'app_open' AND json_extract(props, '$.standalone') = 1) AS aberturas_instalado,
       SUM(name = 'analysis_started')                            AS analises_iniciadas,
       SUM(name = 'analysis_succeeded')                          AS analises_ok,
       SUM(name = 'analysis_failed')                             AS analises_falhadas,
       SUM(name = 'client_error')                                AS erros_cliente,
       SUM(name = 'feedback' AND json_extract(props, '$.rating') = 'up')   AS polegar_cima,
       SUM(name = 'feedback' AND json_extract(props, '$.rating') = 'down') AS polegar_baixo
FROM events
GROUP BY semana
ORDER BY semana DESC;

-- 3. Erros mais frequentes (análise e cliente)
SELECT name,
       COALESCE(json_extract(props, '$.error_type'), json_extract(props, '$.message')) AS erro,
       json_extract(props, '$.screen') AS ecra,
       COUNT(*) AS n,
       COUNT(DISTINCT device) AS dispositivos,
       MAX(ts) AS ultimo
FROM events
WHERE name IN ('analysis_failed', 'client_error')
GROUP BY 1, 2, 3
ORDER BY n DESC
LIMIT 30;

-- 4. Feedback com comentário (o sinal mais útil sobre qualidade)
SELECT ts,
       json_extract(props, '$.rating')     AS nota,
       json_extract(props, '$.wine')       AS vinho,
       json_extract(props, '$.vintage')    AS safra,
       json_extract(props, '$.confidence') AS confianca,
       json_extract(props, '$.comment')    AS comentario
FROM events
WHERE name = 'feedback'
ORDER BY ts DESC
LIMIT 50;

-- 5. Retenção simples: dispositivos com análises em mais de um dia
SELECT COUNT(*) AS dispositivos_recorrentes
FROM (
  SELECT device FROM events
  WHERE name = 'analysis_started'
  GROUP BY device
  HAVING COUNT(DISTINCT substr(ts, 1, 10)) > 1
);

-- 6. Funil de instalação por plataforma
SELECT json_extract(props, '$.variant') AS variante,
       COUNT(DISTINCT device) AS viram_ecra
FROM events
WHERE name = 'install_screen_shown'
GROUP BY variante;

-- 7. Vinhos analisados (quais e com que confiança)
SELECT json_extract(props, '$.wine') AS vinho,
       json_extract(props, '$.vintage') AS safra,
       json_extract(props, '$.tier') AS perfil,
       json_extract(props, '$.confidence') AS confianca,
       ROUND(json_extract(props, '$.latency_ms') / 1000.0, 0) AS segundos
FROM events
WHERE name = 'analysis_succeeded'
ORDER BY ts DESC
LIMIT 50;
