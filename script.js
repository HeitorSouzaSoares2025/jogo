/* ============================================================
   script.js — Shotgun Target (Campo de Tiro)
   Tudo comentado para estudo: lógica, HUD, LocalStorage, sons
   Salve este arquivo como script.js
   ============================================================ */

(() => {
    /* =========================
       CONFIGURAÇÃO DOS NÍVEIS
       Cada nível tem: id, tempo (s), tamanho mínimo/máximo do alvo,
       multiplicador de velocidade, # de pellets por tiro e munição máxima
       ========================= */
    const LEVELS = [
        { id: 1, time: 30, targetMinR: 36, targetMaxR: 48, targetSpeedMul: 1.0, pellets: 8, maxAmmo: 3 },
        { id: 2, time: 30, targetMinR: 26, targetMaxR: 36, targetSpeedMul: 1.4, pellets: 10, maxAmmo: 2 },
        { id: 3, time: 30, targetMinR: 18, targetMaxR: 28, targetSpeedMul: 1.9, pellets: 12, maxAmmo: 1 }
    ];

    /* Configurações gerais */
    const SPREAD_DEG = 18;       // ângulo máximo de espalhamento em graus
    const PELLET_RANGE = 900;    // alcance visual máximo do pellet (px)
    const RELOAD_DURATION = 1200; // tempo de recarga em ms
    const PARTICLE_EXPLOSION = 12; // partículas geradas em explosão de acerto

    /* =========================
       ELEMENTOS DO DOM (conectam HTML ↔ JS)
       IDs devem existir em index.html
       ========================= */
    const startScreen = document.getElementById('startScreen');         // overlay inicial
    const playerNameInput = document.getElementById('playerNameInput'); // campo nome
    const lastRecordEl = document.getElementById('lastRecord');         // mostra recorde na tela inicial
    const startGameBtn = document.getElementById('startGameBtn');       // botão iniciar

    const gameContainer = document.getElementById('gameContainer');     // container do jogo (usado p/ fullscreen)
    const canvas = document.getElementById('gameCanvas');               // canvas do jogo
    const ctx = canvas.getContext('2d', { alpha: false });             // contexto 2D (alpha false para performance)

    // HUD (informações que aparecem na tela durante o jogo)
    const playerNameEl = document.getElementById('playerName');
    const scoreEl = document.getElementById('score');
    const levelEl = document.getElementById('level');
    const timeEl = document.getElementById('time');
    const ammoEl = document.getElementById('ammo');
    const maxAmmoEl = document.getElementById('maxAmmo');
    const difficultyBar = document.getElementById('difficultyBar');

    /* =========================
       VARIÁVEIS DE ESTADO DO JOGO
       ========================= */
    let currentLevelIndex = 0;              // índice em LEVELS
    let currentLevel = LEVELS[currentLevelIndex]; // nível atual (objeto)
    let width = canvas.width;               // largura lógica em CSS px
    let height = canvas.height;             // altura lógica em CSS px

    let score = 0;                          // pontuação acumulada
    let timeLeft = currentLevel.time;       // tempo restante (segundos)
    let ammo = currentLevel.maxAmmo;        // munição atual
    let running = false;                    // se o jogo está rodando agora
    let reloading = false;                  // se está recarregando
    let lastTime = 0;                       // timestamp da última frame (para dt)
    let paused = false;                     // reservado para pausa futura

    // Entidades do jogo
    let targets = [];                       // lista de alvos {x,y,r,vx,vy,wobble,_dead}
    let particles = [];                     // lista de partículas (pellets & explosões)

    /* =========================
       LocalStorage (salvamento local no navegador)
       Chaves usadas:
       - playerName: string
       - highScore: integer
       - unlockedLevel: integer (1..LEVELS.length)
       ========================= */
    let playerName = localStorage.getItem('playerName') || "Jogador";
    let highScore = parseInt(localStorage.getItem('highScore')) || 0;
    let unlockedLevel = parseInt(localStorage.getItem('unlockedLevel')) || 1;

    /* =========================
       Atualiza a HUD (texto e barra) — chamada sempre que algo muda
       ========================= */
    function updateHUD() {
        playerNameEl.textContent = playerName;                     // nome exibido
        scoreEl.textContent = score;                               // pontos
        levelEl.textContent = currentLevel.id;                     // número do nível
        timeEl.textContent = Math.ceil(timeLeft);                  // tempo (arredondado pra cima)
        ammoEl.textContent = ammo;                                 // munição atual
        maxAmmoEl.textContent = currentLevel.maxAmmo;              // munição máxima do nível

        // Preenche a barra de dificuldade: 0% para nível1, 100% para último nível
        const pct = ((currentLevel.id - 1) / (LEVELS.length - 1)) * 100;
        difficultyBar.style.width = pct + '%';
    }

    // Atualiza HUD logo no carregamento (mostra nome salvo, etc.)
    updateHUD();

    /* =========================
       RESIZE DO CANVAS (alta DPI / retina)
       - Mantemos o canvas nítido em telas com devicePixelRatio > 1
       - Canvas CSS deve cobrir a janela inteira
       ========================= */
    function resizeCanvas() {
        // obtém dimensões do viewport
        const clientW = window.innerWidth;
        const clientH = window.innerHeight;

        // calcula pixel ratio para alta resolução
        const ratio = window.devicePixelRatio || 1;

        // define tamanho CSS e real do canvas considerando ratio
        canvas.style.width = clientW + "px";
        canvas.style.height = clientH + "px";
        canvas.width = Math.round(clientW * ratio);
        canvas.height = Math.round(clientH * ratio);

        // ajusta transform para desenhar em coordenadas CSS
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

        // guarda largura/altura em CSS pixels para lógica do jogo
        width = clientW;
        height = clientH;
    }
    // redimensiona ao carregar e quando a janela muda de tamanho
    window.addEventListener('resize', resizeCanvas);
    resizeCanvas();

    /* =========================
       UTILITÁRIOS (funções pequenas que usamos muito)
       ========================= */
    function randRange(min, max) { return min + Math.random() * (max - min); }
    function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

    /* =========================
       ÁUDIO (WebAudio API — gera sons sem arquivos externos)
       - ensureAudio(): cria AudioContext apenas quando necessário
       - playShotSound(): som do disparo (ruído curto + thump)
       - playHitSound(): som de acerto (ping)
       - playLevelUpSound(): som quando avança de nível / fim
       ========================= */
    let audioCtx = null;
    function ensureAudio() {
        if (!audioCtx) {
            audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        }
    }

    function playShotSound() {
        try {
            ensureAudio();
            const ac = audioCtx;
            const now = ac.currentTime;

            // ruído curto (buffer noise)
            const dur = 0.12;
            const bufferSize = Math.floor(ac.sampleRate * dur);
            const buffer = ac.createBuffer(1, bufferSize, ac.sampleRate);
            const data = buffer.getChannelData(0);
            for (let i = 0; i < bufferSize; i++) {
                // decaimento para soar como "estouro"
                data[i] = (Math.random() * 2 - 1) * Math.exp(-6 * i / bufferSize);
            }
            const noise = ac.createBufferSource();
            noise.buffer = buffer;
            const noiseGain = ac.createGain();
            noiseGain.gain.value = 0.6;
            noise.connect(noiseGain).connect(ac.destination);
            noise.start(now);
            noise.stop(now + dur * 0.95);

            // thump (oscillator baixo)
            const osc = ac.createOscillator();
            const oscGain = ac.createGain();
            osc.type = 'sine';
            osc.frequency.value = 160;
            oscGain.gain.value = 0.6;
            osc.connect(oscGain).connect(ac.destination);
            osc.start(now);
            oscGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
            osc.stop(now + 0.12);
        } catch (e) {
            // se o navegador bloquear audio, não faz nada (não quebra o jogo)
            // console.warn('Audio error', e);
        }
    }

    function playHitSound() {
        try {
            ensureAudio();
            const ac = audioCtx;
            const now = ac.currentTime;
            const o = ac.createOscillator();
            const g = ac.createGain();
            o.type = 'sawtooth';
            o.frequency.value = 880;
            g.gain.value = 0.0001;
            o.connect(g).connect(ac.destination);
            o.start(now);
            g.gain.setValueAtTime(0.0001, now);
            g.gain.exponentialRampToValueAtTime(0.18, now + 0.01);
            g.gain.exponentialRampToValueAtTime(0.00001, now + 0.18);
            o.stop(now + 0.18);
        } catch (e) { }
    }

    function playLevelUpSound() {
        try {
            ensureAudio();
            const ac = audioCtx;
            const now = ac.currentTime;
            const freqs = [440, 660, 880];
            freqs.forEach((f, i) => {
                const o = ac.createOscillator();
                const g = ac.createGain();
                o.frequency.value = f;
                o.type = 'sine';
                g.gain.value = 0.0001;
                o.connect(g).connect(ac.destination);
                o.start(now + i * 0.08);
                g.gain.exponentialRampToValueAtTime(0.12, now + i * 0.08 + 0.02);
                g.gain.exponentialRampToValueAtTime(0.00001, now + i * 0.08 + 0.22);
                o.stop(now + i * 0.08 + 0.24);
            });
        } catch (e) { }
    }

    // garante que o primeiro toque em mobile habilite audio (alguns navegadores exigem interação)
    window.addEventListener('touchstart', () => ensureAudio(), { once: true });

    /* =========================
       CRIAÇÃO E MOVIMENTAÇÃO DE ALVOS
       spawnTarget(): cria um alvo novo com posição/velocidade aleatórias
       ========================= */
    function spawnTarget() {
        // raio aleatório dentro do intervalo do nível
        const r = randRange(currentLevel.targetMinR, currentLevel.targetMaxR);

        // posição inicial aleatória dentro dos limites do canvas (com margens)
        const x = randRange(r + 20, width - r - 20);
        const y = randRange(r + 20, height - r - 140); // deixa espaço embaixo para arma/hud

        // velocidade base aleatória ajustada pelo multiplicador do nível
        const speedBase = randRange(20, 60) * currentLevel.targetSpeedMul;

        // direção aleatória convertida em vx,vy (px por segundo)
        const ang = Math.random() * Math.PI * 2;
        const vx = Math.cos(ang) * (speedBase / 60); // dividimos por 60 para suavizar por frame
        const vy = Math.sin(ang) * (speedBase / 60);

        // wobble usado para oscilação leve do alvo
        targets.push({ x, y, r, vx, vy, wobble: Math.random() * 1000, _dead: false });
    }

    /* =========================
       PARTÍCULAS (pellets e explosões)
      Cada partícula tem { x,y, x2,y2, life, t }
       - x,y : origem
       - x2,y2 : destino (ponto final do rastro/explosão)
       - life : duração em segundos
       - t : tempo atual desde criação
       ========================= */
    function spawnPelletParticle(ax, ay, bx, by) {
        particles.push({
            x: ax, y: ay,
            x2: bx, y2: by,
            life: 0.12 + Math.random() * 0.08,
            t: 0
        });
    }

    function spawnExplosion(x, y, magnitude) {
        for (let i = 0; i < Math.round(PARTICLE_EXPLOSION * (magnitude || 1)); i++) {
            particles.push({
                x, y,
                x2: x + (Math.random() - 0.5) * 2 * magnitude * 20,
                y2: y + (Math.random() - 0.5) * 2 * magnitude * 20,
                life: 0.35 + Math.random() * 0.25,
                t: 0
            });
        }
    }

    /* =========================
       RECOIL (efeito visual rápido)
       - adiciona classe ao canvas que reduz levemente o scale
       - essa classe é definida no CSS (.canvas-recoil)
       ========================= */
    function doRecoilBrief() {
        canvas.classList.add('canvas-recoil');
        setTimeout(() => canvas.classList.remove('canvas-recoil'), 80);
    }

    /* =========================
       DISPARO: lógica principal do tiro
       shootAt(clientX, clientY):
         - verifica munição e recarga
         - gera N pellets (currentLevel.pellets)
         - calcula colisões (ponto final e checagem de interseção linha->círculo)
         - aplica pontuação por alvos únicos acertados no disparo
         - criações de partículas e sons
       ========================= */
    function shootAt(clientX, clientY) {
        // se o jogo não estiver rodando ou estiver recarregando, ignorar
        if (!running || reloading) return;

        // sem munição: mostra mensagem (poderia ter feedback visual)
        if (ammo <= 0) {
            flashMessage("Sem munição! Recarregue (R)");
            return;
        }

        // consome munição
        ammo--;
        ammoEl.textContent = ammo;

        // som e recoil
        playShotSound();
        doRecoilBrief();

        // origem do tiro: centro inferior do canvas (ponto da arma)
        const gunX = width / 2;
        const gunY = height - 50;

        // calcula ângulo base para o clique
        const baseAngle = Math.atan2(clientY - gunY, clientX - gunX);

        // coleta hits deste disparo para evitar pontuar o mesmo alvo várias vezes
        const pelletHits = [];

        // gera vários pellets
        for (let i = 0; i < currentLevel.pellets; i++) {
            // espalhamento aleatório em radianos
            const spread = (Math.random() - 0.5) * (SPREAD_DEG * Math.PI / 180);
            const angle = baseAngle + spread;

            // ponto final do pellet (distância aleatória até PELLET_RANGE)
            const px = gunX + Math.cos(angle) * PELLET_RANGE;
            const py = gunY + Math.sin(angle) * PELLET_RANGE;

            // efeito visual do pellet (rastro)
            spawnPelletParticle(gunX, gunY, px, py);

            // verificar colisão com cada alvo
            targets.forEach((t, ti) => {
                // checagem simples: se o ponto final cair dentro do círculo
                const dist = Math.hypot(px - t.x, py - t.y);
                if (dist <= t.r) {
                    pelletHits.push({ targetIndex: ti, pelletEnd: { x: px, y: py } });
                } else {
                    // checagem mais realista: distância do centro do círculo à linha do pellet
                    const ax = gunX, ay = gunY, bx = px, by = py;
                    const vx = bx - ax, vy = by - ay;
                    const wx = t.x - ax, wy = t.y - ay;
                    const c1 = (wx * vx + wy * vy);
                    const c2 = (vx * vx + vy * vy) || 1e-6;
                    const b = c1 / c2;
                    // limitar a projeção entre ax e bx (segmento)
                    const pbx = clamp(ax + b * vx, Math.min(ax, bx), Math.max(ax, bx));
                    const pby = clamp(ay + b * vy, Math.min(ay, by), Math.max(ay, by));
                    const d2 = Math.hypot(pbx - t.x, pby - t.y);
                    if (d2 <= t.r) pelletHits.push({ targetIndex: ti, pelletEnd: { x: pbx, y: pby } });
                }
            });
        }

        // pontuar por alvos únicos atingidos
        if (pelletHits.length > 0) {
            // evita duplicatas
            const hitTargets = {};
            pelletHits.forEach(h => { hitTargets[h.targetIndex] = true; });

            // soma points por alvo único
            let points = 0;
            Object.keys(hitTargets).forEach(idxStr => {
                const idx = parseInt(idxStr);
                const t = targets[idx];
                if (!t) return;
                const base = 100;
                const bonus = Math.round((currentLevel.targetMaxR - t.r) * 1.6);
                points += base + bonus;

                // explosão visual no centro do alvo
                spawnExplosion(t.x, t.y, Math.max(0.6, (currentLevel.targetMaxR - t.r) / 6));

                // marcar alvo como morto (será removido no update)
                t._dead = true;
            });

            // aumentar pontuação e tocar som
            score += points;
            scoreEl.textContent = score;
            playHitSound();
        }

        // auto recarrega se a munição zerar
        if (ammo <= 0) {
            setTimeout(() => doReload(), 120);
        }
    }

    /* =========================
       Função de recarregar a arma (doReload)
       - previne múltiplas recargas simultâneas
       - atualiza HUD após recarga
       ========================= */
    function doReload() {
        if (reloading) return;
        if (ammo >= currentLevel.maxAmmo) return;
        reloading = true;
        // aqui você poderia desabilitar o botão de reload no DOM (se existir)
        setTimeout(() => {
            ammo = currentLevel.maxAmmo;
            ammoEl.textContent = ammo;
            reloading = false;
        }, RELOAD_DURATION);
    }

    /* =========================
       Mensagem rápida (flash) — pode ser melhorada para overlay temporário
       ========================= */
    let flashTimer = 0;
    let flashText = "";
    function flashMessage(txt) {
        flashText = txt;
        flashTimer = 60; // frames aproximados (~1s)
        // atualmente só é desenhado no render, pode-se expandir para DOM
        console.log("FLASH:", txt);
    }

    /* =========================
       UPDATE — lógica por frame (movimenta alvos, partículas, temporizador)
       dt em milissegundos
       ========================= */
    function update(dt) {
        // mover alvos com base na velocidade
        for (let t of targets) {
            // vx, vy foram dados em px/frame-base — usamos dt para suavizar
            t.x += t.vx * dt;
            t.y += t.vy * dt;
            t.wobble += dt;

            // pequena oscilação para parecer que "flutuam"
            t.x += Math.sin(t.wobble * 0.006) * 0.02 * dt;

            // colisão com as bordas: inverte velocidade e garante que não saia da tela
            if (t.x < t.r + 10) { t.x = t.r + 10; t.vx = Math.abs(t.vx); }
            if (t.x > width - t.r - 10) { t.x = width - t.r - 10; t.vx = -Math.abs(t.vx); }
            if (t.y < t.r + 10) { t.y = t.r + 10; t.vy = Math.abs(t.vy); }
            if (t.y > height - t.r - 60) { t.y = height - t.r - 60; t.vy = -Math.abs(t.vy); }
        }

        // remover alvos marcados como mortos (_dead)
        for (let i = targets.length - 1; i >= 0; i--) {
            if (targets[i]._dead) targets.splice(i, 1);
        }

        // número desejado de alvos por nível (pode aumentar por nível)
        const desiredTargets = 3 + currentLevel.id - 1; // 3,4,5 para níveis 1,2,3
        while (targets.length < desiredTargets) spawnTarget();

        // atualizar partículas (rastro dos pellets e explosões)
        for (let i = particles.length - 1; i >= 0; i--) {
            const p = particles[i];
            p.t += dt / 1000; // converte ms → s
            if (p.t >= p.life) {
                particles.splice(i, 1);
            }
        }

        // temporizador do nível (em segundos)
        if (running) {
            timeLeft -= dt / 1000;
            timeLeft = Math.max(0, timeLeft);
            timeEl.textContent = Math.ceil(timeLeft);
            if (timeLeft <= 0) {
                endLevel();
            }
        }

        // decrementa flash timer
        if (flashTimer > 0) flashTimer--;
    }

    /* =========================
       DRAW — desenha tudo no canvas
       (alvos, partículas, arma, HUD flash)
       ========================= */
    function draw() {
        // fundo limpo (vamos apenas pintar um tom por cima da imagem de fundo)
        ctx.fillStyle = "rgba(7,26,43,0.12)";
        ctx.fillRect(0, 0, width, height);

        // desenhar alvos
        for (let t of targets) {
            // sombra
            ctx.beginPath();
            ctx.fillStyle = "rgba(0,0,0,0.25)";
            ctx.arc(t.x + 3, t.y + 4, t.r + 3, 0, Math.PI * 2);
            ctx.fill();

            // gradiente do alvo (mais realista)
            const grad = ctx.createRadialGradient(t.x - t.r * 0.3, t.y - t.r * 0.3, Math.max(2, t.r * 0.05), t.x, t.y, t.r);
            grad.addColorStop(0, "#ffe4e1");
            grad.addColorStop(0.4, "#ff6b6b");
            grad.addColorStop(1, "#802020");
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(t.x, t.y, t.r, 0, Math.PI * 2);
            ctx.fill();

            // bullseye central
            ctx.beginPath();
            ctx.fillStyle = "rgba(0,0,0,0.7)";
            ctx.arc(t.x, t.y, Math.max(4, t.r * 0.18), 0, Math.PI * 2);
            ctx.fill();
        }

        // desenhar partículas (pellets e explosões)
        for (let p of particles) {
            const progress = p.t / Math.max(p.life, 1e-6);
            const x = p.x + (p.x2 - p.x) * progress;
            const y = p.y + (p.y2 - p.y) * progress;
            const alpha = 1 - progress;
            ctx.globalAlpha = alpha;
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(x, y);
            ctx.lineWidth = 1.2 + (1 - progress) * 1.8;
            ctx.strokeStyle = "rgba(255,230,160,0.95)";
            ctx.stroke();
            ctx.globalAlpha = 1;
        }

        // desenhar "espingarda" base na parte inferior (apenas visual)
        const gx = width / 2;
        const gy = height - 50;

        // cano e corpo simples
        ctx.beginPath();
        ctx.fillStyle = "#222";
        ctx.fillRect(gx - 160, gy - 18, 300, 18);
        ctx.beginPath();
        ctx.fillStyle = "#1f2937";
        ctx.fillRect(gx - 160, gy - 6, 248, 14);

        // mira vertical simples
        ctx.beginPath();
        ctx.strokeStyle = "rgba(255,255,255,0.6)";
        ctx.lineWidth = 2;
        ctx.moveTo(gx, gy - 60);
        ctx.lineTo(gx, gy - 10);
        ctx.stroke();

        // HUD flash text (mensagens rápidas)
        if (flashTimer > 0) {
            ctx.globalAlpha = Math.min(1, flashTimer / 60);
            ctx.font = "18px Arial";
            ctx.fillStyle = "rgba(255,240,200,0.95)";
            ctx.fillText(flashText, 18, 34);
            ctx.globalAlpha = 1;
        }
    }

    /* =========================
       GAME LOOP (requestAnimationFrame)
       - controle do tempo e render/update por frame
       ========================= */
    function loop(ts) {
        if (!lastTime) lastTime = ts;    // inicializa lastTime na primeira frame
        const dt = ts - lastTime;        // dt em ms desde a frame anterior
        lastTime = ts;

        update(dt);  // atualiza lógica (movimentos, colisões, timer)
        draw();      // redesenha tudo

        requestAnimationFrame(loop); // solicita próxima frame
    }
    // inicia o loop (mesmo se o jogo não estiver rodando, mantemos animação)
    requestAnimationFrame(loop);

    /* =========================
       INICIAR NÍVEL / FINALIZAR NÍVEL / FINAL DO JOGO
       - startLevel(index): prepara o jogo para o nível index
       - endLevel(): chamado quando o tempo termina
       - finishGame(): chamado após último nível (pode mostrar resultados)
       ========================= */
    function startLevel(index) {
        // atualiza índice e objeto do nível
        currentLevelIndex = index;
        currentLevel = LEVELS[currentLevelIndex];

        // reset básico do nível
        targets = [];
        particles = [];
        timeLeft = currentLevel.time;
        ammo = currentLevel.maxAmmo;
        reloading = false;
        running = true;
        lastTime = 0;

        // spawn inicial de alvos (número baseado no nível)
        const desiredTargets = 3 + currentLevel.id - 1;
        for (let i = 0; i < desiredTargets; i++) spawnTarget();

        // UI: esconder overlay e atualizar HUD
        startScreen.style.display = "none";
        // tornar container visível (se estava hidden) — o CSS do HTML controla a classe
        gameContainer.classList.remove('hidden');

        // se o navegador permitir, entrar em fullscreen para imersão
        if (gameContainer.requestFullscreen) {
            gameContainer.requestFullscreen().catch(() => { /* ignore */ });
        } else if (gameContainer.webkitRequestFullscreen) {
            gameContainer.webkitRequestFullscreen();
        }

        // atualiza HUD e dá uma mensagem curta
        updateHUD();
        flashMessage("Nível " + currentLevel.id + " iniciado! Boa sorte!");
    }

    function endLevel() {
        // para o nível atual
        running = false;

        // atualiza recorde se necessário
        if (score > highScore) {
            highScore = score;
            localStorage.setItem('highScore', String(highScore));
        }

        // desbloqueia próximo nível se ainda não desbloqueado
        if (currentLevel.id >= unlockedLevel && currentLevel.id < LEVELS.length) {
            unlockedLevel = currentLevel.id + 1;
            localStorage.setItem('unlockedLevel', String(unlockedLevel));
        }

        // mensagem simples — poderia ser um overlay customizado (melhor UX)
        // mostramos som de fim / level up
        playLevelUpSound();

        // volta à tela inicial mostrando resultados
        // mantém o nome salvo no LocalStorage
        startScreen.style.display = "flex";
        gameContainer.classList.add('hidden');

        // mostra resumo na área lastRecord (no overlay inicial)
        lastRecordEl.textContent = `Pontuação: ${score} — Recorde: ${highScore} — Nível desbloqueado: ${unlockedLevel}`;
    }

    function finishGame() {
        // caso você queira terminar o jogo depois do último nível
        running = false;
        playLevelUpSound();
        // atualiza recorde e armazenamento (já feito no endLevel)
        // mostra overlay final com mensagem
        startScreen.style.display = "flex";
        gameContainer.classList.add('hidden');
        lastRecordEl.textContent = `Jogo finalizado! Pontuação final: ${score} — Recorde: ${highScore}`;
    }

    /* =========================
       EVENTOS DO USUÁRIO (click, teclado, toque)
       - clique no canvas atira
       - botão iniciar lê nome e inicia nível 0 (ou último desbloqueado)
       - tecla R carrega, espaço inicia (se parar)
       ========================= */

    // clique no canvas (mouse)
    canvas.addEventListener('click', (e) => {
        const rect = canvas.getBoundingClientRect();
        const cx = (e.clientX - rect.left);
        const cy = (e.clientY - rect.top);
        shootAt(cx, cy);
    });

    // toque em mobile (touchstart)
    canvas.addEventListener('touchstart', (e) => {
        // impede scroll ao tocar no canvas
        e.preventDefault();
        const touch = e.touches[0];
        const rect = canvas.getBoundingClientRect();
        const cx = (touch.clientX - rect.left);
        const cy = (touch.clientY - rect.top);
        shootAt(cx, cy);
    }, { passive: false });

    // botão iniciar (overlay)
    startGameBtn.addEventListener('click', () => {
        // pega nome do input (se vazio, usa default)
        playerName = (playerNameInput.value || playerName).trim() || "Jogador";
        // salva no LocalStorage
        localStorage.setItem('playerName', playerName);

        // zera pontuação ao iniciar (poderia permitir continuar, mas escolhemos reiniciar)
        score = 0;

        // inicia primeiro nível desbloqueado (ou 0)
        const startIndex = Math.max(0, Math.min(unlockedLevel - 1, LEVELS.length - 1));
        startLevel(startIndex);
        updateHUD();
    });

    // teclas de atalho: R para recarregar, espaço para iniciar/avançar
    window.addEventListener('keydown', (ev) => {
        if (ev.key.toLowerCase() === 'r') {
            doReload();
        }
        if (ev.key === ' ' && !running) {
            // se overlay estiver visível, simula clique em iniciar (reinicia)
            if (startScreen.style.display !== "none") startGameBtn.click();
            else startLevel(currentLevelIndex);
        }
    });

    /* =========================
       INICIALIZAÇÃO (preenche tela inicial com recorde e nome salvo)
       ========================= */
    function showStartOverlay() {
        // preenche informações do overlay inicial com dados salvos no LocalStorage
        playerNameInput.value = playerName !== "Jogador" ? playerName : "";
        if (highScore > 0) {
            lastRecordEl.textContent = `Recorde: ${highScore} — Nível desbloqueado: ${unlockedLevel}`;
        } else {
            lastRecordEl.textContent = `Nenhum recorde ainda — Boa sorte!`;
        }
        startScreen.style.display = "flex";
        gameContainer.classList.add('hidden');
    }
    // mostra overlay ao carregar o script
    showStartOverlay();

    // Atualiza periodicamente HUD (redundante com updateHUD, mas garante sincronização)
    setInterval(() => {
        maxAmmoEl.textContent = currentLevel.maxAmmo;
        ammoEl.textContent = ammo;
        playerNameEl.textContent = playerName;
        scoreEl.textContent = score;
        timeEl.textContent = Math.ceil(timeLeft);
        levelEl.textContent = currentLevel.id;
        // atualiza barra de dificuldade também
        const pct = ((currentLevel.id - 1) / (LEVELS.length - 1)) * 100;
        difficultyBar.style.width = pct + '%';
    }, 150);

    /* =========================
       Pequena função utilitária para debug (pode ser removida depois)
       ========================= */
    window.__shotgun_debug = {
        spawnTarget,
        getState: () => ({ score, ammo, timeLeft, currentLevelIndex, highScore, unlockedLevel })
    };

    /* =========================
       FIM DO SCRIPT
       ========================= */
})();
