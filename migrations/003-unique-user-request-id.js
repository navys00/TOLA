'use strict';

module.exports = {
  async up(queryInterface) {
    try {
      await queryInterface.removeIndex(
        'bonus_transactions',
        'bonus_transactions_request_id_uq'
      );
    } catch (_) {}
    await queryInterface.addIndex(
      'bonus_transactions',
      ['user_id', 'request_id'],
      {
        name: 'bonus_transactions_user_id_request_id_uq',
        unique: true,
      }
    );
  },

  async down(queryInterface) {
    await queryInterface.removeIndex(
      'bonus_transactions',
      'bonus_transactions_user_id_request_id_uq'
    );
    await queryInterface.addIndex('bonus_transactions', ['request_id'], {
      name: 'bonus_transactions_request_id_uq',
      unique: true,
    });
  },
};
