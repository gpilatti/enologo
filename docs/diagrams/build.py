#!/usr/bin/env python3
"""Gera os diagramas da documentação (PT e EN) a partir de uma só definição.

Uso:  python3 docs/diagrams/build.py
Saída: docs/diagrams/<nome>.<lang>.html  (os PNG exportam-se a partir destes)
"""
import os

HERE = os.path.dirname(os.path.abspath(__file__))

# Paleta clara derivada do app (styles.css). O dourado do app não tem contraste
# suficiente em fundo claro, por isso o destaque é o bordô do logótipo.
C = {
    'paper': '#FAF7F2',
    'ink': '#231F20',
    'muted': '#5C5658',
    'soft': '#6B6466',
    'rule': 'rgba(35,31,32,0.12)',
    'wash': 'rgba(35,31,32,0.02)',
    'accent': '#722F37',
    'accent_tint': 'rgba(114,47,55,0.08)',
    'link': '#7A5E2C',
}
SANS = "'Inter', system-ui, sans-serif"
MONO = "'Geist Mono', ui-monospace, monospace"
SERIF = "'Cormorant Garamond', Georgia, serif"
FONTS = ('https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@500;600'
         '&family=Inter:wght@400;600&family=Geist+Mono:wght@400;500&display=swap')


def esc(s):
    return s.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')


def page(lang, slug, eyebrow, title, desc, w, h, body, y0=0):
    return f'''<!DOCTYPE html>
<html lang="{lang}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>{esc(title)}</title>
<link href="{FONTS}" rel="stylesheet">
<style>
  *, *::before, *::after {{ box-sizing: border-box; margin: 0; padding: 0; }}
  body {{ font-family: {SANS}; background: {C['paper']}; color: {C['ink']}; padding: 2.5rem 1rem; display: flex; justify-content: center; }}
  .frame {{ max-width: {w}px; width: 100%; min-width: 0; }}
  .eyebrow {{ font-family: {MONO}; font-size: 0.66rem; font-weight: 500; letter-spacing: 0.18em; text-transform: uppercase; color: {C['muted']}; margin-bottom: 0.5rem; }}
  h1 {{ font-family: {SERIF}; font-weight: 600; font-size: clamp(1.6rem, 2.4vw + 0.8rem, 2.2rem); line-height: 1.15; margin-bottom: 1.25rem; }}
  .diagram-container {{ width: 100%; overflow-x: auto; }}
  svg {{ width: 100%; min-width: {w}px; display: block; }}
  @media print {{ .diagram-container {{ overflow-x: visible; }} svg {{ min-width: 0; }} }}
</style>
</head>
<body>
<div class="frame">
  <p class="eyebrow">{esc(eyebrow)}</p>
  <h1>{esc(title)}</h1>
  <div class="diagram-container">
  <svg viewBox="0 {y0} {w} {h}" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="{slug}-title {slug}-desc">
    <title id="{slug}-title">{esc(title)}</title>
    <desc id="{slug}-desc">{esc(desc)}</desc>
    <defs>
      <marker id="arrow" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><polygon points="0 0, 8 3, 0 6" fill="{C['muted']}"/></marker>
      <marker id="arrow-accent" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><polygon points="0 0, 8 3, 0 6" fill="{C['accent']}"/></marker>
      <marker id="arrow-link" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><polygon points="0 0, 8 3, 0 6" fill="{C['link']}"/></marker>
      <marker id="arrow-open" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><polyline points="0 0, 8 3, 0 6" fill="none" stroke="{C['muted']}" stroke-width="1.2"/></marker>
    </defs>
    <rect x="0" y="{y0}" width="{w}" height="{h}" fill="{C['paper']}"/>
{body}
  </svg>
  </div>
</div>
</body>
</html>
'''


# ---------- primitivas ----------

def text(x, y, s, size=12, fill=None, family=SANS, anchor='middle', weight=None, ls=None):
    a = f' font-weight="{weight}"' if weight else ''
    a += f' letter-spacing="{ls}"' if ls else ''
    return (f'    <text x="{x}" y="{y}" fill="{fill or C["ink"]}" font-size="{size}" '
            f'font-family="{family}" text-anchor="{anchor}"{a}>{esc(s)}</text>')


def label(x, y, s, fill=None):
    """Etiqueta de seta: mono 8px, maiúsculas, sobre máscara opaca, centrada em x."""
    w = int(len(s) * 8 * 0.62 + len(s) * 0.5 + 12)
    w += (4 - w % 4) % 4
    return (f'    <rect x="{x - w // 2}" y="{y - 9}" width="{w}" height="12" fill="{C["paper"]}"/>\n'
            + text(x, y, s, 8, fill or C['muted'], MONO, ls='0.06em'))


def side_label(x, y, s, fill=None):
    """Etiqueta ao lado de um segmento vertical em x (nunca em cima da linha)."""
    w = int(len(s) * 8 * 0.62 + len(s) * 0.5 + 12)
    w += (4 - w % 4) % 4
    return label(x + 4 + w // 2, y, s, fill)


def node(x, y, w, h, name, sub, tag=None, focal=False):
    stroke = C['accent'] if focal else C['ink']
    fill = C['accent_tint'] if focal else C['paper']
    out = [f'    <rect x="{x}" y="{y}" width="{w}" height="{h}" rx="6" fill="{C["paper"]}"/>',
           f'    <rect x="{x}" y="{y}" width="{w}" height="{h}" rx="6" fill="{fill}" stroke="{stroke}" stroke-width="{1.4 if focal else 1}"/>']
    cy = y + h // 2
    if tag:
        tw = int(len(tag) * 7 * 0.62 + len(tag) * 1.2 + 10)
        tw += (4 - tw % 4) % 4
        out.append(f'    <rect x="{x + 8}" y="{y + 8}" width="{tw}" height="12" rx="2" fill="none" stroke="{stroke}" stroke-width="0.6"/>')
        out.append(text(x + 8 + tw // 2, y + 17, tag, 7, C['accent'] if focal else C['muted'], MONO, ls='0.14em'))
        cy += 6
    out.append(text(x + w // 2, cy - 2, name, 12, C['ink'], SANS, weight=600))
    out.append(text(x + w // 2, cy + 14, sub, 9, C['soft'], MONO))
    return '\n'.join(out)


def zone(x, y, w, h, name):
    lw = int(len(name) * 7 * 0.62 + len(name) * 1 + 16)
    lw += (4 - lw % 4) % 4
    return '\n'.join([
        f'    <rect x="{x}" y="{y}" width="{w}" height="{h}" rx="8" fill="{C["wash"]}" stroke="{C["rule"]}" stroke-width="0.8"/>',
        f'    <rect x="{x + 16}" y="{y + 4}" width="{lw}" height="12" rx="2" fill="{C["paper"]}"/>',
        text(x + 16 + lw // 2, y + 13, name, 7, C['soft'], MONO, ls='0.14em'),
    ])


def line(x1, y1, x2, y2, color='muted', dash=None, marker='arrow', width=1.2):
    d = f' stroke-dasharray="{dash}"' if dash else ''
    m = f' marker-end="url(#{marker})"' if marker else ''
    return f'    <line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{C[color]}" stroke-width="{width}"{d}{m}/>'


def path(d, color='muted', dash=None, marker='arrow', width=1.2):
    da = f' stroke-dasharray="{dash}"' if dash else ''
    return f'    <path d="{d}" fill="none" stroke="{C[color]}" stroke-width="{width}"{da} marker-end="url(#{marker})"/>'


def legend(y, items, x0=40, x1=1240, step=200):
    out = [f'    <line x1="{x0}" y1="{y}" x2="{x1}" y2="{y}" stroke="{C["rule"]}" stroke-width="0.8"/>',
           text(x0, y + 16, items[0], 8, C['muted'], MONO, 'start', ls='0.18em')]
    x = x0
    for kind, s in items[1]:
        cy = y + 34
        if kind == 'focal':
            out.append(f'    <rect x="{x}" y="{cy - 6}" width="20" height="12" rx="3" fill="{C["accent_tint"]}" stroke="{C["accent"]}" stroke-width="1.2"/>')
        elif kind == 'box':
            out.append(f'    <rect x="{x}" y="{cy - 6}" width="20" height="12" rx="3" fill="{C["paper"]}" stroke="{C["ink"]}" stroke-width="1"/>')
        elif kind == 'zone':
            out.append(f'    <rect x="{x}" y="{cy - 6}" width="20" height="12" rx="3" fill="{C["wash"]}" stroke="{C["rule"]}" stroke-width="0.8"/>')
        elif kind in ('link', 'muted', 'accent'):
            mk = {'link': 'arrow-link', 'muted': 'arrow', 'accent': 'arrow-accent'}[kind]
            out.append(line(x, cy, x + 20, cy, kind, marker=mk))
        elif kind == 'dashed':
            out.append(line(x, cy, x + 20, cy, 'muted', '4,3'))
        elif kind == 'async':
            out.append(line(x, cy, x + 20, cy, 'muted', '4,3', 'arrow-open'))
        elif kind == 'frame':
            out.append(f'    <rect x="{x}" y="{cy - 6}" width="20" height="12" rx="2" fill="{C["wash"]}" stroke="rgba(35,31,32,0.22)" stroke-width="1"/>')
        elif kind == 'curve':
            out.append(line(x, cy, x + 20, cy, 'muted', marker=None, width=1.5))
            out.append(f'    <circle cx="{x + 10}" cy="{cy}" r="3" fill="{C["muted"]}"/>')
        elif kind == 'trough':
            out.append(line(x, cy, x + 20, cy, 'accent', marker=None, width=1.5))
            out.append(f'    <circle cx="{x + 10}" cy="{cy}" r="3" fill="{C["accent"]}"/>')
        elif kind == 'pain':
            out.append(f'    <rect x="{x}" y="{cy - 5}" width="20" height="10" rx="2" fill="{C["accent_tint"]}" stroke="rgba(114,47,55,0.5)" stroke-width="0.8" stroke-dasharray="3,3"/>')
        out.append(text(x + 28, cy + 3, s, 9, C['muted'], SANS, 'start'))
        x += step
    return '\n'.join(out)


# ---------- 1. Arquitetura ----------

ARCH = {
    'pt': dict(
        eyebrow='Arquitetura · Enólogo', title='Como as peças se ligam',
        desc='Arquitetura do Enólogo: o PWA no telemóvel guarda a adega localmente e fala só com um Cloudflare Worker, que guarda a chave, aplica quotas, regista custos em D1, chama o Claude Sonnet com pesquisa web e pede ao Claude Opus, o enólogo-chefe, que reveja o rascunho.',
        z_phone='TELEMÓVEL DO UTILIZADOR', z_cf='CLOUDFLARE', z_an='ANTHROPIC',
        idb=('Adega local', 'IndexedDB · fichas e fotos'), sw=('Service worker', 'cache · funciona offline'),
        pwa=('PWA Enólogo', 'HTML, CSS e JS sem build'), pages=('GitHub Pages', 'gpilatti.github.io/enologo'),
        worker=('Worker enologo-api', 'chave API · quotas · custo'), d1=('D1 na Europa', 'analyses · events'),
        claude=('Claude Sonnet 5.5', 'investigador · streaming'), search=('Pesquisa web', 'críticos · colheitas'),
        opus=('Claude Opus 5.5', 'enólogo-chefe · revisão'), l_draft='RASCUNHO', l_verdict='PARECER',
        l_files='FICHEIROS', l_req='FOTO + CONTEXTO', l_back='FICHA EM SSE', l_ask='PROMPT + FOTO', l_stream='STREAM SSE',
        l_log='CUSTO · EVENTOS',
        legend=('LEGENDA', [('focal', 'Único ponto com a chave'), ('box', 'Componente'), ('link', 'Pedido HTTPS'),
                            ('dashed', 'Resposta em streaming'), ('zone', 'Onde corre')]),
    ),
    'en': dict(
        eyebrow='Architecture · Enólogo', title='How the pieces connect',
        desc='Enólogo architecture: the PWA on the phone keeps the cellar locally and talks only to a Cloudflare Worker, which holds the key, enforces quotas, logs costs in D1, calls Claude Sonnet with web search and asks Claude Opus, the head sommelier, to review the draft.',
        z_phone="USER'S PHONE", z_cf='CLOUDFLARE', z_an='ANTHROPIC',
        idb=('Local cellar', 'IndexedDB · cards and photos'), sw=('Service worker', 'cache · works offline'),
        pwa=('Enólogo PWA', 'HTML, CSS and JS, no build'), pages=('GitHub Pages', 'gpilatti.github.io/enologo'),
        worker=('enologo-api Worker', 'API key · quotas · cost'), d1=('D1 in Europe', 'analyses · events'),
        claude=('Claude Sonnet 5.5', 'researcher · streaming'), search=('Web search', 'critics · vintages'),
        opus=('Claude Opus 5.5', 'head sommelier · review'), l_draft='DRAFT', l_verdict='REVIEW',
        l_files='STATIC FILES', l_req='PHOTO+CONTEXT', l_back='CARD VIA SSE', l_ask='PROMPT + PHOTO', l_stream='SSE STREAM',
        l_log='COST · EVENTS',
        legend=('LEGEND', [('focal', 'Only place with the key'), ('box', 'Component'), ('link', 'HTTPS request'),
                           ('dashed', 'Streamed response'), ('zone', 'Where it runs')]),
    ),
}


def architecture(t):
    b = []
    b.append(zone(40, 96, 400, 456, t['z_phone']))
    b.append(zone(520, 96, 360, 456, t['z_cf']))
    b.append(zone(960, 96, 280, 456, t['z_an']))
    # setas primeiro
    b.append(line(152, 280, 152, 220))                       # PWA -> IndexedDB
    b.append(line(328, 280, 328, 220))                       # PWA -> SW
    b.append(line(240, 600, 240, 356, 'link', marker='arrow-link'))  # Pages -> PWA
    b.append(side_label(240, 484, t['l_files'], C['link']))
    b.append(line(408, 304, 548, 304, 'link', marker='arrow-link'))  # PWA -> Worker
    b.append(label(480, 294, t['l_req'], C['link']))
    b.append(line(552, 332, 412, 332, 'muted', '4,3'))       # Worker -> PWA
    b.append(label(480, 352, t['l_back']))
    b.append(line(848, 304, 988, 304, 'link', marker='arrow-link'))  # Worker -> Claude
    b.append(label(920, 294, t['l_ask'], C['link']))
    b.append(line(992, 332, 852, 332, 'muted', '4,3'))       # Claude -> Worker
    b.append(label(920, 352, t['l_stream']))
    b.append(line(700, 356, 700, 444))                       # Worker -> D1
    b.append(side_label(700, 404, t['l_log']))
    b.append(line(1100, 356, 1100, 444))                     # Claude -> pesquisa
    b.append(path('M 760,280 V 176 H 988', 'link', marker='arrow-link'))   # Worker -> Opus
    b.append(label(900, 166, t['l_draft'], C['link']))
    b.append(path('M 992,204 H 796 V 276', 'muted', '4,3'))               # Opus -> Worker
    b.append(label(900, 224, t['l_verdict']))
    # nós
    b.append(node(72, 148, 160, 68, *t['idb']))
    b.append(node(248, 148, 160, 68, *t['sw']))
    b.append(node(72, 280, 336, 76, *t['pwa'], tag='PWA'))
    b.append(node(140, 600, 200, 64, *t['pages']))
    b.append(node(552, 280, 296, 76, *t['worker'], tag='PROXY', focal=True))
    b.append(node(552, 448, 296, 68, *t['d1']))
    b.append(node(992, 280, 216, 76, *t['claude'], tag='LLM'))
    b.append(node(992, 448, 216, 68, *t['search']))
    b.append(node(992, 148, 216, 68, *t['opus'], tag='LLM'))
    b.append(legend(684, t['legend'], step=232))
    return '\n'.join(b)


# ---------- 2. Sequência de uma análise ----------

SEQ = {
    'pt': dict(
        eyebrow='Sequência · Enólogo', title='O que acontece numa análise',
        desc='Sequência de uma análise: o app envia a foto ao Worker, que verifica quotas em D1 e chama o Claude Sonnet com pesquisa web; o rascunho volta em streaming e o app pede a revisão do Claude Opus, o enólogo-chefe, que pode pedir pesquisas dirigidas e uma segunda revisão; o app guarda a ficha revista e o Worker regista o custo.',
        actors=[('Adega local', 'IndexedDB'), ('App', 'telemóvel'), ('Worker', 'Cloudflare'), ('Claude', 'Sonnet · Opus'), ('D1', 'Cloudflare')],
        m1='FOTO+CONTEXTO', m2='QUOTA E TETO', m3='LIMITE OK', m4='SONNET: PROMPT+FOTO', self='PESQUISA WEB',
        loop='[até 5 pesquisas]', m5='STREAM SSE', m6='RASCUNHO EM SSE', opt='[pause_turn]', m7='RETOMA PEDIDO',
        r1='PEDE REVISÃO', r2='OPUS: RASCUNHO+FOTO', r3='PARECER (JSON)', opt2='[deepen]', r4='PESQUISA DIRIGIDA + 2.ª REVISÃO',
        r5='FICHA REVISTA', m8='CUSTO+TOKENS', m9='GUARDA FICHA',
        legend=('LEGENDA', [('link', 'Pedido'), ('dashed', 'Resposta'), ('accent', 'Resultado principal'),
                            ('async', 'Registo assíncrono'), ('frame', 'Repetição ou caso opcional')]),
    ),
    'en': dict(
        eyebrow='Sequence · Enólogo', title='What happens in one analysis',
        desc='Sequence of one analysis: the app sends the photo to the Worker, which checks quotas in D1 and calls Claude Sonnet with web search; the draft streams back and the app asks Claude Opus, the head sommelier, to review it, which may request targeted searches and a second review; the app stores the reviewed card and the Worker logs the cost.',
        actors=[('Local cellar', 'IndexedDB'), ('App', 'phone'), ('Worker', 'Cloudflare'), ('Claude', 'Sonnet · Opus'), ('D1', 'Cloudflare')],
        m1='PHOTO+CONTEXT', m2='QUOTA + BUDGET', m3='WITHIN LIMIT', m4='SONNET: PROMPT+PHOTO', self='WEB SEARCH',
        loop='[up to 5 searches]', m5='SSE STREAM', m6='DRAFT VIA SSE', opt='[pause_turn]', m7='RESUME CALL',
        r1='ASK FOR REVIEW', r2='OPUS: DRAFT+PHOTO', r3='REVIEW (JSON)', opt2='[deepen]', r4='TARGETED SEARCH + 2ND REVIEW',
        r5='REVIEWED CARD', m8='COST+TOKENS', m9='SAVE CARD',
        legend=('LEGEND', [('link', 'Request'), ('dashed', 'Response'), ('accent', 'Main result'),
                           ('async', 'Async logging'), ('frame', 'Loop or optional case')]),
    ),
}


def sequence(t):
    X = [140, 380, 640, 900, 1140]
    b = []
    top, bottom = 112, 852
    # fragmentos (atrás de tudo)
    def frame(x, y, w, h, op, guard):
        tw = 44
        return '\n'.join([
            f'    <rect x="{x}" y="{y}" width="{w}" height="{h}" rx="4" fill="{C["wash"]}" stroke="rgba(35,31,32,0.22)" stroke-width="1"/>',
            f'    <rect x="{x}" y="{y}" width="{tw}" height="16" rx="2" fill="{C["paper"]}" stroke="rgba(35,31,32,0.22)" stroke-width="1"/>',
            text(x + tw // 2, y + 12, op, 8, C['muted'], MONO, ls='0.12em'),
            text(x + tw + 8, y + 12, guard, 8, C['muted'], MONO, 'start', ls='0.04em'),
        ])
    b.append(frame(852, 296, 216, 88, 'LOOP', t['loop']))
    b.append(frame(340, 428, 340, 64, 'OPT', t['opt']))
    b.append(frame(340, 668, 600, 56, 'OPT', t['opt2']))
    # lifelines
    for x in X:
        b.append(f'    <line x1="{x}" y1="{top}" x2="{x}" y2="{bottom}" stroke="rgba(35,31,32,0.20)" stroke-width="1" stroke-dasharray="3,3"/>')
    # barras de ativação
    def act(x, y1, y2):
        return f'    <rect x="{x - 4}" y="{y1}" width="8" height="{y2 - y1}" fill="rgba(35,31,32,0.06)" stroke="{C["muted"]}" stroke-width="0.8"/>'
    b.append(act(X[1], 152, 836))
    b.append(act(X[2], 160, 796))
    b.append(act(X[3], 268, 408))
    b.append(act(X[3], 604, 640))
    b.append(act(X[4], 196, 232))
    b.append(act(X[4], 780, 800))
    # mensagens (y cresce para baixo)
    def msg(i, j, y, s, color='muted', dash=None, marker='arrow'):
        x1, x2 = X[i], X[j]
        d = 4 if x2 > x1 else -4
        lab_x = (x1 + x2) // 2
        return line(x1 + d, y, x2 - d, y, color, dash, marker) + '\n' + label(lab_x, y - 8, s, C[color] if color != 'muted' else None)
    b.append(msg(1, 2, 168, t['m1'], 'link', marker='arrow-link'))
    b.append(msg(2, 4, 204, t['m2']))
    b.append(msg(4, 2, 232, t['m3'], dash='4,3'))
    b.append(msg(2, 3, 276, t['m4'], 'link', marker='arrow-link'))
    # auto-mensagem: pesquisa web
    b.append(path(f'M 904,332 H 944 V 356 H 908', 'muted'))
    b.append(text(952, 348, t['self'], 8, C['muted'], MONO, 'start', ls='0.06em'))
    b.append(msg(3, 2, 408, t['m5'], dash='4,3'))
    b.append(msg(1, 2, 472, t['m7']))
    b.append(msg(2, 1, 524, t['m6'], dash='4,3'))
    b.append(msg(1, 2, 568, t['r1'], 'link', marker='arrow-link'))
    b.append(msg(2, 3, 604, t['r2'], 'link', marker='arrow-link'))
    b.append(msg(3, 2, 640, t['r3'], dash='4,3'))
    b.append(msg(1, 3, 708, t['r4']))
    b.append(msg(2, 1, 756, t['r5'], 'accent', marker='arrow-accent'))
    b.append(msg(2, 4, 790, t['m8'], dash='4,3', marker='arrow-open'))
    b.append(msg(1, 0, 828, t['m9']))
    # atores
    for x, (n, s) in zip(X, t['actors']):
        focal = n == 'Worker'
        b.append(node(x - 88, 48, 176, 60, n, s, focal=focal))
    b.append(legend(876, t['legend'], step=232))
    return '\n'.join(b)


# ---------- 3. Percurso do tester ----------

JOUR = {
    'pt': dict(
        eyebrow='Percurso do utilizador · Enólogo', title='Do link no WhatsApp à primeira ficha',
        desc='Percurso de um tester em cinco etapas, com a curva de sentimento: começa neutro, cai na instalação, sobe ao fotografar, desce um pouco durante a espera e chega ao ponto alto na ficha.',
        stages=['Recebe o link', 'Instala', 'Fotografa', 'Espera a análise', 'Lê a ficha'],
        levels=['ALTO', 'NEUTRO', 'BAIXO'], rows=['AÇÕES', 'ONDE', 'EVENTOS'],
        actions=['Toca no link no grupo', 'Abre no browser certo', 'Foto do rótulo e guarda', 'Vê pesquisas e fontes', 'Janela, veredicto, avaliação'],
        touch=['WhatsApp', 'ecrã de instalação', 'câmara · formulário', 'progresso ao vivo · 1 a 3 min', 'ficha'],
        events=['app_open', 'install_prompt', 'analysis_started', 'analysis_succeeded', 'feedback'],
        pains=['BROWSER DO WHATSAPP', 'ANDROID: ABRIR PELO ÍCONE'],
        legend=('LEGENDA', [('curve', 'Sentimento'), ('trough', 'Ponto mais baixo'), ('pain', 'Atrito conhecido')]),
        stage_word='ETAPA',
    ),
    'en': dict(
        eyebrow='User journey · Enólogo', title='From the WhatsApp link to the first card',
        desc='A tester journey in five stages with a sentiment curve: neutral at the start, a dip at installation, up when taking the photo, slightly down while waiting, and highest when reading the card.',
        stages=['Gets the link', 'Installs', 'Takes the photo', 'Waits', 'Reads the card'],
        levels=['HIGH', 'NEUTRAL', 'LOW'], rows=['ACTIONS', 'WHERE', 'EVENTS'],
        actions=['Taps the link in the group', 'Opens the right browser', 'Label photo, storage', 'Sees searches, sources', 'Window, verdict, rating'],
        touch=['WhatsApp', 'install screen', 'camera · form', 'live progress · 1 to 3 min', 'card'],
        events=['app_open', 'install_prompt', 'analysis_started', 'analysis_succeeded', 'feedback'],
        pains=['WHATSAPP BROWSER', 'ANDROID: OPEN FROM ICON'],
        legend=('LEGEND', [('curve', 'Sentiment'), ('trough', 'Lowest point'), ('pain', 'Known friction')]),
        stage_word='STAGE',
    ),
}


def journey(t):
    b = []
    cx = [164 + i * 224 for i in range(5)]
    for i, s in enumerate(t['stages']):
        b.append(text(cx[i], 40, f"{t['stage_word']} {i + 1}", 8, C['muted'], MONO, ls='0.14em'))
        b.append(text(cx[i], 60, s, 12, C['ink'], SANS, weight=600))
    H, N, L = 100, 180, 260
    for y, lv in zip((H, N, L), t['levels']):
        b.append(f'    <line x1="64" y1="{y}" x2="1160" y2="{y}" stroke="{C["rule"]}" stroke-width="0.8"/>')
        b.append(text(56, y + 4, lv, 8, C['muted'], MONO, 'end', ls='0.10em'))
    ys = [N, L, 140, 220, H]
    b.append(f'    <polyline points="{cx[0]},{ys[0]} {cx[1]},{ys[1]}" fill="none" stroke="{C["accent"]}" stroke-width="1.5"/>')
    pts = ' '.join(f'{cx[i]},{ys[i]}' for i in range(1, 5))
    b.append(f'    <polyline points="{pts}" fill="none" stroke="{C["muted"]}" stroke-width="1.5" stroke-linejoin="round"/>')
    for i in range(5):
        b.append(f'    <circle cx="{cx[i]}" cy="{ys[i]}" r="5" fill="{C["accent"] if i == 1 else C["muted"]}"/>')
    for y in (280, 380, 428):
        b.append(f'    <line x1="64" y1="{y}" x2="1160" y2="{y}" stroke="{C["rule"]}" stroke-width="0.8"/>')
    b.append(text(56, 304, t['rows'][0], 8, C['muted'], MONO, 'end', ls='0.14em'))
    b.append(text(56, 408, t['rows'][1], 8, C['muted'], MONO, 'end', ls='0.14em'))
    b.append(text(56, 456, t['rows'][2], 8, C['muted'], MONO, 'end', ls='0.14em'))
    for i in range(5):
        b.append(text(cx[i], 304, t['actions'][i], 12, C['ink'], SANS))
        b.append(text(cx[i], 408, t['touch'][i], 9, C['muted'], MONO))
        b.append(text(cx[i], 456, t['events'][i], 9, C['soft'], MONO))
    for k, p in enumerate(t['pains']):
        y = 320 + k * 22
        b.append(f'    <rect x="{cx[1] - 96}" y="{y}" width="192" height="16" rx="2" fill="{C["accent_tint"]}" stroke="rgba(114,47,55,0.5)" stroke-width="0.8" stroke-dasharray="3,3"/>')
        b.append(text(cx[1], y + 11, p, 8, C['accent'], MONO, ls='0.04em'))
    b.append(legend(484, t['legend'], x0=40, x1=1160, step=200))
    return '\n'.join(b)


def main():
    specs = [
        ('arquitetura', 'architecture', ARCH, architecture, 1280, 680, 64),
        ('analise', 'analysis', SEQ, sequence, 1280, 900, 24),
        ('percurso', 'journey', JOUR, journey, 1200, 528, 16),
    ]
    for pt_name, en_name, data, fn, w, h, y0 in specs:
        for lang, name in (('pt', pt_name), ('en', en_name)):
            t = data[lang]
            slug = f'{name}-{lang}'
            html = page('pt-PT' if lang == 'pt' else 'en', slug, t['eyebrow'], t['title'], t['desc'], w, h, fn(t), y0)
            with open(os.path.join(HERE, f'{name}.{lang}.html'), 'w', encoding='utf-8') as f:
                f.write(html)
            print('ok', f'{name}.{lang}.html')


if __name__ == '__main__':
    main()
