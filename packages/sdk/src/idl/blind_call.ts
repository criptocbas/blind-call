/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/blind_call.json`.
 */
export type BlindCall = {
  "address": "3P9KAHk8wpwxy6sRS6HGH8WAmVpSFaHZNLCb3S5izb8h",
  "metadata": {
    "name": "blindCall",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "BLIND CALL — 30-Second Leveraged Hold'em on Solana (MagicBlock PER TEE + Pyth Lazer)"
  },
  "instructions": [
    {
      "name": "cancelTable",
      "discriminator": [
        242,
        161,
        251,
        74,
        29,
        143,
        155,
        203
      ],
      "accounts": [
        {
          "name": "authorityA",
          "writable": true,
          "signer": true
        },
        {
          "name": "table",
          "writable": true
        },
        {
          "name": "vaultAuth",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116,
                  95,
                  97,
                  117,
                  116,
                  104
                ]
              },
              {
                "kind": "account",
                "path": "table"
              }
            ]
          }
        },
        {
          "name": "tableVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "table"
              }
            ]
          }
        },
        {
          "name": "authorityAAta",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": []
    },
    {
      "name": "claimPayout",
      "discriminator": [
        127,
        240,
        132,
        62,
        227,
        198,
        146,
        133
      ],
      "accounts": [
        {
          "name": "table",
          "writable": true
        },
        {
          "name": "vaultAuth",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116,
                  95,
                  97,
                  117,
                  116,
                  104
                ]
              },
              {
                "kind": "account",
                "path": "table"
              }
            ]
          }
        },
        {
          "name": "tableVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "table"
              }
            ]
          }
        },
        {
          "name": "authorityAAta",
          "writable": true
        },
        {
          "name": "authorityBAta",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": []
    },
    {
      "name": "createTable",
      "discriminator": [
        214,
        142,
        131,
        250,
        242,
        83,
        135,
        185
      ],
      "accounts": [
        {
          "name": "authorityA",
          "writable": true,
          "signer": true
        },
        {
          "name": "mint"
        },
        {
          "name": "authorityAAta",
          "writable": true
        },
        {
          "name": "table",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  116,
                  97,
                  98,
                  108,
                  101
                ]
              },
              {
                "kind": "arg",
                "path": "tableId"
              }
            ]
          }
        },
        {
          "name": "vaultAuth",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116,
                  95,
                  97,
                  117,
                  116,
                  104
                ]
              },
              {
                "kind": "account",
                "path": "table"
              }
            ]
          }
        },
        {
          "name": "tableVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "table"
              }
            ]
          }
        },
        {
          "name": "seatSecretA",
          "writable": true
        },
        {
          "name": "scanIntelA",
          "writable": true
        },
        {
          "name": "priceFeed",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  105,
                  99,
                  101,
                  95,
                  102,
                  101,
                  101,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "table"
              }
            ]
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "tableId",
          "type": "u64"
        },
        {
          "name": "approvedSignerA",
          "type": "pubkey"
        },
        {
          "name": "deposit",
          "type": "u64"
        },
        {
          "name": "ante",
          "type": "u64"
        },
        {
          "name": "scanFee",
          "type": "u64"
        },
        {
          "name": "isTurboReplay",
          "type": "bool"
        },
        {
          "name": "isBotTable",
          "type": "bool"
        },
        {
          "name": "initialPriceE8",
          "type": "i64"
        }
      ]
    },
    {
      "name": "delegatePda",
      "discriminator": [
        248,
        217,
        193,
        46,
        124,
        191,
        64,
        135
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "bufferPda",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  117,
                  102,
                  102,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "pda"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                35,
                99,
                141,
                34,
                188,
                240,
                96,
                241,
                30,
                81,
                53,
                130,
                27,
                185,
                213,
                54,
                105,
                65,
                254,
                245,
                26,
                230,
                228,
                212,
                190,
                159,
                37,
                58,
                23,
                233,
                102,
                190
              ]
            }
          }
        },
        {
          "name": "delegationRecordPda",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "pda"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "delegationMetadataPda",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110,
                  45,
                  109,
                  101,
                  116,
                  97,
                  100,
                  97,
                  116,
                  97
                ]
              },
              {
                "kind": "account",
                "path": "pda"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "pda",
          "writable": true
        },
        {
          "name": "ownerProgram",
          "address": "3P9KAHk8wpwxy6sRS6HGH8WAmVpSFaHZNLCb3S5izb8h"
        },
        {
          "name": "delegationProgram",
          "address": "DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "kind",
          "type": {
            "defined": {
              "name": "delegateKind"
            }
          }
        },
        {
          "name": "tableId",
          "type": "u64"
        },
        {
          "name": "tableKey",
          "type": "pubkey"
        },
        {
          "name": "validator",
          "type": {
            "option": "pubkey"
          }
        }
      ]
    },
    {
      "name": "finalizeUndelegate",
      "discriminator": [
        207,
        137,
        78,
        165,
        131,
        136,
        142,
        250
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "table",
          "writable": true
        },
        {
          "name": "seatSecretA",
          "writable": true
        },
        {
          "name": "seatSecretB",
          "writable": true
        },
        {
          "name": "scanIntelA",
          "writable": true
        },
        {
          "name": "scanIntelB",
          "writable": true
        },
        {
          "name": "priceFeed",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  105,
                  99,
                  101,
                  95,
                  102,
                  101,
                  101,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "table"
              }
            ]
          }
        },
        {
          "name": "magicContext",
          "writable": true
        },
        {
          "name": "magicProgram"
        },
        {
          "name": "tableVault"
        },
        {
          "name": "vaultAuth"
        },
        {
          "name": "authorityAAta"
        },
        {
          "name": "authorityBAta"
        },
        {
          "name": "ephemeralVault",
          "writable": true,
          "optional": true
        },
        {
          "name": "permissionProgram",
          "optional": true
        },
        {
          "name": "seatPermA",
          "writable": true,
          "optional": true
        },
        {
          "name": "seatPermB",
          "writable": true,
          "optional": true
        },
        {
          "name": "scanPermA",
          "writable": true,
          "optional": true
        },
        {
          "name": "scanPermB",
          "writable": true,
          "optional": true
        }
      ],
      "args": []
    },
    {
      "name": "flipSides",
      "discriminator": [
        115,
        91,
        32,
        210,
        167,
        83,
        79,
        227
      ],
      "accounts": [
        {
          "name": "signer",
          "signer": true
        },
        {
          "name": "table",
          "writable": true
        },
        {
          "name": "seatSecret",
          "writable": true
        },
        {
          "name": "otherSeatSecret",
          "docs": [
            "Non-flipping opponent seat: atomically marked at the same `current_price`",
            "whenever `table.last_price_e8` advances, eliminating any single-slot",
            "shared-table vs. private-seat mark discrepancy!"
          ],
          "writable": true
        },
        {
          "name": "priceFeed",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  105,
                  99,
                  101,
                  95,
                  102,
                  101,
                  101,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "table"
              }
            ]
          }
        },
        {
          "name": "pythOracle",
          "optional": true
        }
      ],
      "args": []
    },
    {
      "name": "initSeatPermissions",
      "discriminator": [
        249,
        73,
        200,
        231,
        59,
        18,
        190,
        212
      ],
      "accounts": [
        {
          "name": "table",
          "writable": true
        },
        {
          "name": "seatSecret",
          "writable": true
        },
        {
          "name": "scanIntel",
          "writable": true
        },
        {
          "name": "seatPermission",
          "writable": true,
          "optional": true
        },
        {
          "name": "scanPermission",
          "writable": true,
          "optional": true
        },
        {
          "name": "ephemeralVault",
          "writable": true,
          "optional": true
        },
        {
          "name": "magicProgram",
          "optional": true
        },
        {
          "name": "permissionProgram",
          "optional": true
        }
      ],
      "args": [
        {
          "name": "seatIdx",
          "type": "u8"
        }
      ]
    },
    {
      "name": "joinTable",
      "discriminator": [
        14,
        117,
        84,
        51,
        95,
        146,
        171,
        70
      ],
      "accounts": [
        {
          "name": "authorityB",
          "writable": true,
          "signer": true
        },
        {
          "name": "table",
          "writable": true
        },
        {
          "name": "authorityBAta",
          "writable": true
        },
        {
          "name": "tableVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "table"
              }
            ]
          }
        },
        {
          "name": "seatSecretB",
          "writable": true
        },
        {
          "name": "scanIntelB",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "approvedSignerB",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "playerAction",
      "discriminator": [
        37,
        85,
        25,
        135,
        200,
        116,
        96,
        101
      ],
      "accounts": [
        {
          "name": "signer",
          "writable": true,
          "signer": true
        },
        {
          "name": "table",
          "writable": true
        },
        {
          "name": "seatSecretA",
          "writable": true
        },
        {
          "name": "seatSecretB",
          "writable": true
        },
        {
          "name": "scanIntelA",
          "writable": true
        },
        {
          "name": "scanIntelB",
          "writable": true
        },
        {
          "name": "priceFeed",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  105,
                  99,
                  101,
                  95,
                  102,
                  101,
                  101,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "table"
              }
            ]
          }
        },
        {
          "name": "magicContext",
          "writable": true,
          "optional": true
        },
        {
          "name": "magicProgram",
          "optional": true
        },
        {
          "name": "tableVault",
          "optional": true
        },
        {
          "name": "vaultAuth",
          "optional": true
        },
        {
          "name": "authorityAAta",
          "optional": true
        },
        {
          "name": "authorityBAta",
          "optional": true
        },
        {
          "name": "ephemeralVault",
          "writable": true,
          "optional": true
        },
        {
          "name": "permissionProgram",
          "optional": true
        },
        {
          "name": "seatPermA",
          "writable": true,
          "optional": true
        },
        {
          "name": "seatPermB",
          "writable": true,
          "optional": true
        },
        {
          "name": "scanPermA",
          "writable": true,
          "optional": true
        },
        {
          "name": "scanPermB",
          "writable": true,
          "optional": true
        }
      ],
      "args": [
        {
          "name": "action",
          "type": {
            "defined": {
              "name": "actionKind"
            }
          }
        }
      ]
    },
    {
      "name": "processUndelegation",
      "discriminator": [
        196,
        28,
        41,
        206,
        48,
        37,
        51,
        167
      ],
      "accounts": [
        {
          "name": "baseAccount",
          "writable": true
        },
        {
          "name": "buffer",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  110,
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  101,
                  45,
                  98,
                  117,
                  102,
                  102,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "baseAccount"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                181,
                183,
                0,
                225,
                242,
                87,
                58,
                192,
                204,
                6,
                34,
                1,
                52,
                74,
                207,
                151,
                184,
                53,
                6,
                235,
                140,
                229,
                25,
                152,
                204,
                98,
                126,
                24,
                147,
                128,
                167,
                62
              ]
            }
          }
        },
        {
          "name": "payer",
          "writable": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "accountSeeds",
          "type": {
            "vec": "bytes"
          }
        }
      ]
    },
    {
      "name": "scanOpponent",
      "discriminator": [
        12,
        4,
        61,
        168,
        185,
        190,
        164,
        89
      ],
      "accounts": [
        {
          "name": "signer",
          "signer": true
        },
        {
          "name": "table",
          "writable": true
        },
        {
          "name": "targetSeatSecret"
        },
        {
          "name": "targetScanIntel",
          "writable": true
        },
        {
          "name": "scanPermission",
          "writable": true,
          "optional": true
        },
        {
          "name": "ephemeralVault",
          "writable": true,
          "optional": true
        },
        {
          "name": "magicProgram",
          "optional": true
        },
        {
          "name": "permissionProgram",
          "optional": true
        }
      ],
      "args": []
    },
    {
      "name": "sealHand",
      "discriminator": [
        121,
        87,
        150,
        86,
        178,
        255,
        105,
        160
      ],
      "accounts": [
        {
          "name": "signer",
          "signer": true
        },
        {
          "name": "table",
          "writable": true
        },
        {
          "name": "seatSecret",
          "writable": true
        },
        {
          "name": "priceFeed",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  105,
                  99,
                  101,
                  95,
                  102,
                  101,
                  101,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "table"
              }
            ]
          }
        },
        {
          "name": "pythOracle",
          "optional": true
        }
      ],
      "args": [
        {
          "name": "side",
          "type": "i8"
        },
        {
          "name": "leverage",
          "type": "u16"
        }
      ]
    },
    {
      "name": "settlePayoutsL1",
      "discriminator": [
        53,
        188,
        2,
        92,
        172,
        2,
        239,
        54
      ],
      "accounts": [
        {
          "name": "table",
          "writable": true
        },
        {
          "name": "vaultAuth",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116,
                  95,
                  97,
                  117,
                  116,
                  104
                ]
              },
              {
                "kind": "account",
                "path": "table"
              }
            ]
          }
        },
        {
          "name": "tableVault",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "table"
              }
            ]
          }
        },
        {
          "name": "authorityAAta",
          "writable": true
        },
        {
          "name": "authorityBAta",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "sourceProgram",
          "address": "3P9KAHk8wpwxy6sRS6HGH8WAmVpSFaHZNLCb3S5izb8h"
        },
        {
          "name": "escrowAuth"
        },
        {
          "name": "escrow",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "showdown",
      "discriminator": [
        42,
        62,
        227,
        166,
        247,
        144,
        182,
        162
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "table",
          "writable": true
        },
        {
          "name": "seatSecretA",
          "writable": true
        },
        {
          "name": "seatSecretB",
          "writable": true
        },
        {
          "name": "scanIntelA",
          "writable": true
        },
        {
          "name": "scanIntelB",
          "writable": true
        },
        {
          "name": "priceFeed",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  105,
                  99,
                  101,
                  95,
                  102,
                  101,
                  101,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "table"
              }
            ]
          }
        },
        {
          "name": "pythOracle",
          "optional": true
        },
        {
          "name": "magicContext",
          "writable": true,
          "optional": true
        },
        {
          "name": "magicProgram",
          "optional": true
        },
        {
          "name": "tableVault",
          "optional": true
        },
        {
          "name": "vaultAuth",
          "optional": true
        },
        {
          "name": "authorityAAta",
          "optional": true
        },
        {
          "name": "authorityBAta",
          "optional": true
        },
        {
          "name": "ephemeralVault",
          "writable": true,
          "optional": true
        },
        {
          "name": "permissionProgram",
          "optional": true
        },
        {
          "name": "seatPermA",
          "writable": true,
          "optional": true
        },
        {
          "name": "seatPermB",
          "writable": true,
          "optional": true
        },
        {
          "name": "scanPermA",
          "writable": true,
          "optional": true
        },
        {
          "name": "scanPermB",
          "writable": true,
          "optional": true
        }
      ],
      "args": []
    },
    {
      "name": "tickMarket",
      "discriminator": [
        152,
        213,
        67,
        35,
        69,
        138,
        194,
        25
      ],
      "accounts": [
        {
          "name": "signer",
          "docs": [
            "Optional signer required ONLY when pushing a `turbo_price_e8` on a Turbo Replay table"
          ],
          "signer": true,
          "optional": true
        },
        {
          "name": "table",
          "writable": true
        },
        {
          "name": "seatSecretA",
          "writable": true
        },
        {
          "name": "seatSecretB",
          "writable": true
        },
        {
          "name": "priceFeed",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  105,
                  99,
                  101,
                  95,
                  102,
                  101,
                  101,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "table"
              }
            ]
          }
        },
        {
          "name": "pythOracle",
          "optional": true
        }
      ],
      "args": [
        {
          "name": "turboPriceE8",
          "type": {
            "option": "i64"
          }
        }
      ]
    }
  ],
  "accounts": [
    {
      "name": "priceFeed",
      "discriminator": [
        189,
        103,
        252,
        23,
        152,
        35,
        243,
        156
      ]
    },
    {
      "name": "scanIntel",
      "discriminator": [
        51,
        248,
        198,
        74,
        56,
        210,
        55,
        227
      ]
    },
    {
      "name": "seatSecret",
      "discriminator": [
        182,
        72,
        214,
        153,
        148,
        124,
        217,
        62
      ]
    },
    {
      "name": "table",
      "discriminator": [
        34,
        100,
        138,
        97,
        236,
        129,
        230,
        112
      ]
    }
  ],
  "events": [
    {
      "name": "handResolved",
      "discriminator": [
        205,
        0,
        234,
        65,
        250,
        201,
        175,
        77
      ]
    },
    {
      "name": "handStarted",
      "discriminator": [
        92,
        115,
        135,
        103,
        133,
        169,
        143,
        43
      ]
    },
    {
      "name": "opponentScanned",
      "discriminator": [
        141,
        59,
        195,
        48,
        114,
        163,
        240,
        232
      ]
    },
    {
      "name": "payoutsSettledL1",
      "discriminator": [
        94,
        142,
        90,
        192,
        73,
        142,
        154,
        222
      ]
    },
    {
      "name": "playerActed",
      "discriminator": [
        234,
        216,
        112,
        164,
        39,
        147,
        50,
        87
      ]
    },
    {
      "name": "tableCreated",
      "discriminator": [
        164,
        233,
        12,
        97,
        250,
        213,
        187,
        147
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "invalidTableParams",
      "msg": "Invalid deposit, ante, or scan fee parameters"
    },
    {
      "code": 6001,
      "name": "invalidPhase",
      "msg": "Action not allowed in current table phase"
    },
    {
      "code": 6002,
      "name": "unauthorizedSigner",
      "msg": "Signer is not authorized for this seat"
    },
    {
      "code": 6003,
      "name": "invalidSeatIndex",
      "msg": "Invalid seat index (must be 0 or 1)"
    },
    {
      "code": 6004,
      "name": "alreadySealed",
      "msg": "Seat has already sealed its hand"
    },
    {
      "code": 6005,
      "name": "invalidSide",
      "msg": "Invalid position side (must be +1 LONG or -1 SHORT)"
    },
    {
      "code": 6006,
      "name": "invalidLeverage",
      "msg": "Invalid leverage tier (must be 50, 250, or 1000)"
    },
    {
      "code": 6007,
      "name": "invalidPrice",
      "msg": "Invalid or non-positive oracle price"
    },
    {
      "code": 6008,
      "name": "invalidOracleAccount",
      "msg": "Oracle account owner or key mismatch"
    },
    {
      "code": 6009,
      "name": "staleOraclePrice",
      "msg": "Oracle price feed is stale"
    },
    {
      "code": 6010,
      "name": "mathOverflow",
      "msg": "Arithmetic overflow"
    },
    {
      "code": 6011,
      "name": "invalidRaiseAmount",
      "msg": "Raise amount must be > 0 and <= min(remaining_stack_a, remaining_stack_b)"
    },
    {
      "code": 6012,
      "name": "raiseAlreadyPending",
      "msg": "Cannot raise while another raise is already pending"
    },
    {
      "code": 6013,
      "name": "raiseLockedNearShowdown",
      "msg": "Raises are locked in the final 5 seconds of the hand"
    },
    {
      "code": 6014,
      "name": "noPendingRaise",
      "msg": "No pending raise to call or fold against"
    },
    {
      "code": 6015,
      "name": "cannotRespondToOwnRaise",
      "msg": "Raiser cannot call or fold their own pending raise"
    },
    {
      "code": 6016,
      "name": "scanLockedNearShowdown",
      "msg": "Scans are locked in the final 3 seconds of the hand"
    },
    {
      "code": 6017,
      "name": "alreadyScanned",
      "msg": "Player has already scanned this hand"
    },
    {
      "code": 6018,
      "name": "insufficientStackForScan",
      "msg": "Insufficient remaining stack after reserving required call amount"
    },
    {
      "code": 6019,
      "name": "flipAlreadyUsed",
      "msg": "Flip Sides has already been used this hand"
    },
    {
      "code": 6020,
      "name": "ghostCannotFlip",
      "msg": "Silently liquidated Ghost hands cannot Flip Sides — bluff a fold instead"
    },
    {
      "code": 6021,
      "name": "handNotExpired",
      "msg": "Hand clock has not expired yet"
    },
    {
      "code": 6022,
      "name": "handExpired",
      "msg": "Hand clock has expired — call showdown to finalize"
    },
    {
      "code": 6023,
      "name": "liveOracleRequired",
      "msg": "Live mode requires authoritative Pyth Lazer SOL/USD oracle account"
    },
    {
      "code": 6024,
      "name": "turboPriceNotAllowedInLiveMode",
      "msg": "Turbo replay price injection is forbidden on a live Pyth table"
    },
    {
      "code": 6025,
      "name": "unauthorizedTurboPusher",
      "msg": "Only an authorized seat signer or authority may push Turbo Replay prices"
    },
    {
      "code": 6026,
      "name": "solvencyViolation",
      "msg": "Solvency conservation invariant violated"
    },
    {
      "code": 6027,
      "name": "alreadySettled",
      "msg": "Table payouts have already been settled on L1"
    },
    {
      "code": 6028,
      "name": "notReadyForSettlement",
      "msg": "Table is not ready for L1 settlement"
    },
    {
      "code": 6029,
      "name": "invalidOpponent",
      "msg": "Player B cannot be the same authority in PvP mode unless bot flag is set"
    },
    {
      "code": 6030,
      "name": "invalidTargetSeat",
      "msg": "Target seat account does not match expected opponent seat"
    }
  ],
  "types": [
    {
      "name": "actionKind",
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "raise",
            "fields": [
              {
                "name": "amount",
                "type": "u64"
              }
            ]
          },
          {
            "name": "call"
          },
          {
            "name": "check"
          },
          {
            "name": "fold"
          }
        ]
      }
    },
    {
      "name": "delegateKind",
      "docs": [
        "Generic PDA delegation kind so every gameplay PDA delegates cleanly with",
        "MagicBlock's `#[delegate]` macro without exceeding the 1232-byte legacy tx limit."
      ],
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "table"
          },
          {
            "name": "seatSecretA"
          },
          {
            "name": "seatSecretB"
          },
          {
            "name": "scanIntelA"
          },
          {
            "name": "scanIntelB"
          },
          {
            "name": "priceFeed"
          }
        ]
      }
    },
    {
      "name": "handResolved",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "table",
            "type": "pubkey"
          },
          {
            "name": "winnerSeat",
            "type": "u8"
          },
          {
            "name": "outcomeCode",
            "type": {
              "defined": {
                "name": "outcomeCode"
              }
            }
          },
          {
            "name": "payoutA",
            "type": "u64"
          },
          {
            "name": "payoutB",
            "type": "u64"
          },
          {
            "name": "finalPriceE8",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "handStarted",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "table",
            "type": "pubkey"
          },
          {
            "name": "startPriceE8",
            "type": "i64"
          },
          {
            "name": "handStartedAtMs",
            "type": "i64"
          },
          {
            "name": "phaseEndsAtMs",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "opponentScanned",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "table",
            "type": "pubkey"
          },
          {
            "name": "scannerSeat",
            "type": "u8"
          },
          {
            "name": "targetSeat",
            "type": "u8"
          },
          {
            "name": "scannedAtMs",
            "type": "i64"
          },
          {
            "name": "pot",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "outcomeCode",
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "none"
          },
          {
            "name": "standardPnlWin"
          },
          {
            "name": "foldWin"
          },
          {
            "name": "autoFoldTimeout"
          },
          {
            "name": "ghostPot"
          },
          {
            "name": "counterFlipTrap"
          },
          {
            "name": "exposedGhost"
          },
          {
            "name": "deadReadScan"
          },
          {
            "name": "splitPotTie"
          }
        ]
      }
    },
    {
      "name": "payoutsSettledL1",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "table",
            "type": "pubkey"
          },
          {
            "name": "authorityA",
            "type": "pubkey"
          },
          {
            "name": "payoutA",
            "type": "u64"
          },
          {
            "name": "authorityB",
            "type": "pubkey"
          },
          {
            "name": "payoutB",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "phase",
      "type": {
        "kind": "enum",
        "variants": [
          {
            "name": "waitingForPlayerB"
          },
          {
            "name": "preparing"
          },
          {
            "name": "sealing"
          },
          {
            "name": "street1"
          },
          {
            "name": "street2"
          },
          {
            "name": "settling"
          },
          {
            "name": "settled"
          }
        ]
      }
    },
    {
      "name": "playerActed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "table",
            "type": "pubkey"
          },
          {
            "name": "seatIdx",
            "type": "u8"
          },
          {
            "name": "action",
            "type": "u8"
          },
          {
            "name": "amount",
            "type": "u64"
          },
          {
            "name": "pot",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "priceFeed",
      "docs": [
        "Delegated per-table PriceFeed PDA used for optional `TURBO VOL REPLAY` mode",
        "(and as a resilient fallback snapshot if external oracle temporarily stalls)."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "table",
            "type": "pubkey"
          },
          {
            "name": "priceE8",
            "type": "i64"
          },
          {
            "name": "publishTimeMs",
            "type": "i64"
          },
          {
            "name": "isTurboReplay",
            "type": "bool"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "scanIntel",
      "docs": [
        "Selective-disclosure PDA revealed to the scanner on `scan_opponent`.",
        "Intentionally stores ONLY direction + timestamp so scanning NEVER leaks",
        "leverage, entry price, liquidation price, or Silent Liquidation Ghost status!"
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "table",
            "type": "pubkey"
          },
          {
            "name": "targetSeatIdx",
            "type": "u8"
          },
          {
            "name": "scanned",
            "type": "bool"
          },
          {
            "name": "revealedSide",
            "type": "i8"
          },
          {
            "name": "scannedAtMs",
            "type": "i64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "seatSecret",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "table",
            "type": "pubkey"
          },
          {
            "name": "seatIdx",
            "type": "u8"
          },
          {
            "name": "authority",
            "type": "pubkey"
          },
          {
            "name": "approvedSigner",
            "type": "pubkey"
          },
          {
            "name": "sealed",
            "type": "bool"
          },
          {
            "name": "side",
            "type": "i8"
          },
          {
            "name": "leverage",
            "type": "u16"
          },
          {
            "name": "entryPriceE8",
            "type": "i64"
          },
          {
            "name": "liqPriceE8",
            "type": "i64"
          },
          {
            "name": "realizedPnlBps",
            "type": "i64"
          },
          {
            "name": "markedPnlBps",
            "type": "i64"
          },
          {
            "name": "flipUsed",
            "type": "bool"
          },
          {
            "name": "counterFlipped",
            "type": "bool"
          },
          {
            "name": "liquidated",
            "type": "bool"
          },
          {
            "name": "liquidatedAtMs",
            "type": "i64"
          },
          {
            "name": "liquidatedAtSlot",
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "table",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "tableId",
            "type": "u64"
          },
          {
            "name": "mint",
            "type": "pubkey"
          },
          {
            "name": "authorityA",
            "type": "pubkey"
          },
          {
            "name": "authorityB",
            "type": "pubkey"
          },
          {
            "name": "approvedSignerA",
            "type": "pubkey"
          },
          {
            "name": "approvedSignerB",
            "type": "pubkey"
          },
          {
            "name": "depositA",
            "type": "u64"
          },
          {
            "name": "depositB",
            "type": "u64"
          },
          {
            "name": "ante",
            "type": "u64"
          },
          {
            "name": "scanFee",
            "type": "u64"
          },
          {
            "name": "remainingStackA",
            "type": "u64"
          },
          {
            "name": "remainingStackB",
            "type": "u64"
          },
          {
            "name": "committedA",
            "type": "u64"
          },
          {
            "name": "committedB",
            "type": "u64"
          },
          {
            "name": "pot",
            "type": "u64"
          },
          {
            "name": "pendingRaise",
            "type": "u64"
          },
          {
            "name": "raiserSeat",
            "type": "u8"
          },
          {
            "name": "phase",
            "type": {
              "defined": {
                "name": "phase"
              }
            }
          },
          {
            "name": "handStartedAtMs",
            "type": "i64"
          },
          {
            "name": "phaseEndsAtMs",
            "type": "i64"
          },
          {
            "name": "startPriceE8",
            "type": "i64"
          },
          {
            "name": "lastPriceE8",
            "type": "i64"
          },
          {
            "name": "lastTickAtMs",
            "type": "i64"
          },
          {
            "name": "isTurboReplay",
            "type": "bool"
          },
          {
            "name": "isBotTable",
            "type": "bool"
          },
          {
            "name": "permsReadyA",
            "type": "bool"
          },
          {
            "name": "permsReadyB",
            "type": "bool"
          },
          {
            "name": "aScannedBAtMs",
            "type": "i64"
          },
          {
            "name": "bScannedAAtMs",
            "type": "i64"
          },
          {
            "name": "aSealed",
            "type": "bool"
          },
          {
            "name": "bSealed",
            "type": "bool"
          },
          {
            "name": "winnerSeat",
            "type": "u8"
          },
          {
            "name": "payoutA",
            "type": "u64"
          },
          {
            "name": "payoutB",
            "type": "u64"
          },
          {
            "name": "outcomeCode",
            "type": {
              "defined": {
                "name": "outcomeCode"
              }
            }
          },
          {
            "name": "revealedSideA",
            "type": "i8"
          },
          {
            "name": "revealedLevA",
            "type": "u16"
          },
          {
            "name": "revealedPnlBpsA",
            "type": "i64"
          },
          {
            "name": "revealedLiqA",
            "type": "bool"
          },
          {
            "name": "revealedSideB",
            "type": "i8"
          },
          {
            "name": "revealedLevB",
            "type": "u16"
          },
          {
            "name": "revealedPnlBpsB",
            "type": "i64"
          },
          {
            "name": "revealedLiqB",
            "type": "bool"
          },
          {
            "name": "settled",
            "type": "bool"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "tableCreated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "table",
            "type": "pubkey"
          },
          {
            "name": "tableId",
            "type": "u64"
          },
          {
            "name": "authorityA",
            "type": "pubkey"
          },
          {
            "name": "deposit",
            "type": "u64"
          },
          {
            "name": "ante",
            "type": "u64"
          },
          {
            "name": "scanFee",
            "type": "u64"
          },
          {
            "name": "isTurboReplay",
            "type": "bool"
          }
        ]
      }
    }
  ]
};
