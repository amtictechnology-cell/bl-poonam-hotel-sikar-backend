module.exports = {
  HOTEL_NAME: 'BL Poonam Hotel',
  ROLES: {
    OWNER: 'OWNER',
    STAFF: 'STAFF',
  },
  DRIVER_ROLE: 'DRIVER',
  ENTRY_TYPES: {
    NORMAL: 'NORMAL',
    QUICK: 'QUICK',
  },
  FOOD_OPTIONS: {
    FOOD: 'FOOD',
    WITHOUT_FOOD: 'WITHOUT_FOOD',
  },
  COMMISSION_STATUSES: {
    PENDING: 'PENDING',
    APPROVED: 'APPROVED',
  },
  COUNTERS: {
    DRIVER_GLOBAL_SEQUENCE: 'driver_global_sequence',
    DRIVER_ENTRY_SEQUENCE: 'driver_entry_sequence',
  },
  BRANCHES: [
    {
      name: 'Sikar',
      code: 'SIKAR',
      address: 'Sikar Highway, Rajasthan',
      phone: '7740938053',
    },
    {
      name: 'Ranoli',
      code: 'RANOLI',
      address: 'Ranoli NH-52, Sikar, Rajasthan',
      phone: '7740938053',
    },
    {
      name: 'Gokulpura',
      code: 'GOKULPURA',
      address: 'Gokulpura Bypass, Sikar, Rajasthan',
      phone: '7740938053',
    },
  ],
  DEFAULT_USERS: [
    {
      name: 'BL Poonam Owner',
      mobile: '7740938053',
      password: process.env.OWNER_FIXED_PASSWORD || 'pintu@2003',
      role: 'OWNER',
    },
    {
      name: 'BL Poonam Staff',
      mobile: '7740938054',
      password: process.env.STAFF_FIXED_PASSWORD || 'pintusikar@2002',
      role: 'STAFF',
    },
  ],
  SOCKET_EVENTS: {
    DRIVER_CREATED: 'driver:created',
    DRIVER_UPDATED: 'driver:updated',
    DRIVER_DELETED: 'driver:deleted',
    DRIVER_RECENT: 'driver:recent',
    ENTRY_CREATED: 'driver-entry:created',
    ENTRY_UPDATED: 'driver-entry:updated',
    ENTRY_DELETED: 'driver-entry:deleted',
    DASHBOARD_UPDATED: 'dashboard:updated',
    STAFF_LOGIN_UPDATED: 'staff-login:updated',
    STAFF_BLOCKED: 'staff:blocked',
  },
};
