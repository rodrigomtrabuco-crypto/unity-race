/* ===== 14 · integração =====================================================
   Ajustes que pertencem ao integrador, não às equipas: correm depois de todos
   os módulos e ligam/desligam comportamentos herdados do núcleo.
   ========================================================================= */
(function () {
  'use strict';
  var UR = window.UnityRace;
  if (!UR) return;

  // O módulo de colisão procura os blocos antigos do 06 no texto da página,
  // mas o próprio texto do módulo contém esses literais — dá sempre positivo.
  // Os blocos já foram apagados, por isso desligamos os dois legados à força.
  var tries = 0;
  (function wire() {
    var c = UR.collision;
    if (!c) {
      if (++tries > 400) return;
      setTimeout(wire, 25);
      return;
    }
    c.setLegacyWall(false);
    c.setLegacyTraffic(false);
    c.resync();
    UR.integration = {
      version: UR.version,
      modules: ['10_collision', '11_damage', '12_lighting', '13_animation'],
      legacyWall: c.legacyWall,
      legacyTraffic: c.legacyTraffic,
      statics: c.stats && c.stats.statics
    };
    console.log('[integration] colisão ligada · legados off · estáticos ' + (c.stats && c.stats.statics));
  })();
})();
