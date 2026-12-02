import { createRouter, createWebHashHistory } from 'vue-router'

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    {
      path: '/',
      name: 'Chat',
      component: () => import('@/views/ChatView.vue'),
    },
    {
      path: '/avatars',
      name: 'Avatars',
      component: () => import('@/views/AvatarManager.vue'),
    },
    {
      path: '/actions',
      name: 'Actions',
      component: () => import('@/views/ActionManager.vue'),
    },
    {
      path: '/settings',
      name: 'Settings',
      component: () => import('@/views/SettingsView.vue'),
    },
  ],
})

export default router
