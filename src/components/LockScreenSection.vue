<script setup lang="ts">
// Lecteur plein écran sur l'écran verrouillé (Android, option, 0.15.0) : pochette, titre,
// avancement et commandes par-dessus l'écran verrouillé, façon Apple Music. Le lecteur est natif
// (LockPlayer.kt, scripts/android-patch.mjs) ; ici, seulement l'interrupteur et l'autorisation
// « notifications plein écran » qu'Android 14 et plus demande à la personne.
import { onBeforeUnmount, onMounted, ref } from "vue";
import { useUiStore } from "@/stores/ui";
import Icon from "./Icon.vue";

const ui = useUiStore();
const bridge = typeof window !== "undefined" ? window.AndroidLockScreen : undefined;
const available = !!bridge?.available();
const enabled = ref(!!bridge?.enabled());
const allowed = ref(!!bridge?.allowed());

/** Retour des réglages d'Android : l'autorisation a pu changer. */
function refresh() {
  if (!bridge || document.hidden) return;
  enabled.value = bridge.enabled();
  allowed.value = bridge.allowed();
}
onMounted(() => document.addEventListener("visibilitychange", refresh));
onBeforeUnmount(() => document.removeEventListener("visibilitychange", refresh));

function setEnabled(on: boolean) {
  if (!bridge) return;
  bridge.setEnabled(on);
  enabled.value = on;
  allowed.value = bridge.allowed();
  if (on && allowed.value) ui.notify("Lecteur sur l'écran verrouillé activé : éteignez l'écran pendant la lecture pour le voir.");
}
</script>

<template>
  <section v-if="available" class="section-card">
    <h2><Icon name="phone" :size="17" /> Écran verrouillé</h2>
    <label class="toggle">
      <input type="checkbox" :checked="enabled" @change="setEnabled(($event.target as HTMLInputElement).checked)" />
      <span>Lecteur plein écran sur l'écran verrouillé (pochette, titre, avancement, commandes)</span>
    </label>
    <p class="muted small">
      Quand l'écran s'éteint pendant la lecture, le lecteur s'affiche au réveil par-dessus l'écran verrouillé. Rien d'autre de
      l'appli n'y est accessible ; un appui sur la pochette ouvre les paroles, et glisser vers le haut ramène l'écran de verrouillage du téléphone. La notification de lecture reste comme avant.
    </p>
    <p v-if="enabled && !allowed" class="warn small">
      Android doit permettre à Music Player d'afficher des notifications en plein écran.
      <button type="button" class="pill pill-ghost" @click="bridge?.openPermission()">Autoriser</button>
    </p>
  </section>
</template>

<style scoped>
.warn {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  margin-top: var(--space-2);
  color: var(--warning, var(--accent));
}
</style>
