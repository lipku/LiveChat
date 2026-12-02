<template>
  <div class="app-shell">
    <aside class="app-sidebar">
      <SideNav />
    </aside>
    <div class="app-main">
      <Topbar />
      <main class="app-content">
        <div class="page-content">
          <router-view v-slot="{ Component }">
            <keep-alive>
              <component :is="Component" />
            </keep-alive>
          </router-view>
        </div>
      </main>
    </div>
  </div>
</template>

<script setup lang="ts">
import SideNav from './SideNav.vue'
import Topbar from './Topbar.vue'
</script>

<style scoped>
.app-shell {
  display: flex;
  height: 100vh;
  overflow: hidden;
  background: var(--bg);
}

.app-sidebar {
  width: var(--sidebar-w);
  flex: none;
  height: 100%;
}

.app-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  height: 100%;
}

.app-content {
  flex: 1;
  overflow-y: auto;
  padding: 30px 36px 44px;
}

.page-content {
  max-width: 1560px;
  margin: 0 auto;
}
</style>
