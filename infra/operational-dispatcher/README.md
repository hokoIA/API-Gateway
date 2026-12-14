# Despachante diário do Ciclo Operacional

O EventBridge Scheduler chama uma Lambda On-Demand às 00:15 em `America/Sao_Paulo`. A Lambda calcula o dia operacional anterior e chama somente a rota interna do Gateway. Ela não acessa RDS nem n8n e não aguarda o processamento OID.

O template nasce com `ScheduleState=DISABLED`. Habilitar somente depois de aplicar a migration, publicar a rota interna, configurar o segredo compartilhado e disponibilizar o worker com os três workflows operacionais.

O segredo aceita uma string simples ou JSON `{ "shared_secret": "..." }`. Nenhum valor secreto pertence a este diretório.
