/* Doomscroll Lectures: the on-device AI writer, page side.
   Downloads an open model (Qwen3.5 by Alibaba's Qwen team, Apache-2.0) once from Hugging Face, from a pinned version.
   Every 16 MB piece is checked against the fingerprint this app ships with before it goes into the browser's storage,
   so a damaged or changed file is never kept. The model then runs on the viewer's graphics card in a worker
   (engine/ai-worker.js) that reads only those stored files. Nothing the viewer pastes leaves the computer.

   DSLAiWriter.init({ base, fromFolder, localText, localBytes })
   DSLAiWriter.status(key)                       -> { state: 'ready'|'not-set-up'|'partial'|'no-gpu'|'no-storage', model, bytes, stored }
   DSLAiWriter.setup(key, onStep, signal)        -> downloads and checks what isn't stored yet ({ done, total } as it goes)
   DSLAiWriter.remove()                          -> deletes the stored model
   DSLAiWriter.write(key, messages, onText, onStatus, signal) -> { text, tokens, seconds } */
(function (root) {
  'use strict';
  const HF = 'https://huggingface.co/';
  const CACHE = 'dsl-ai-writer-v1';
  const MODELS = {"std":{"name":"Qwen3.5 4B","repo":"onnx-community/Qwen3.5-4B-ONNX-OPT","dtype":"q4","revision":"bb072268d0912bdc5cf4f41c8c6f53a03fd68624","files":[{"name":"chat_template.jinja","bytes":7756,"chunk":16777216,"sha256":["a4aee8afcf2e0711942cf848899be66016f8d14a889ff9ede07bca099c28f715"]},{"name":"config.json","bytes":3198,"chunk":16777216,"sha256":["c6f9834460177e3821e035900320fa24bd11ad1c9f14bfe2e78e4398e38c4937"]},{"name":"generation_config.json","bytes":248,"chunk":16777216,"sha256":["dc0cbe66543f310896469b7b1448af792f403293a1080baaf04d586c57b23e48"]},{"name":"tokenizer.json","bytes":19226111,"chunk":16777216,"sha256":["5777a28a6fd0da82f5f5f83771a15680679a8f7192497ee8f1725879c6b1f965","fb3aa13a89bc7ab7e8345be1b50363758b1f64a21b809d0b02c5c70c68049458"]},{"name":"tokenizer_config.json","bytes":10070,"chunk":16777216,"sha256":["2653056d02b8cf4452fa17e0048ec1d1504a2650d719ea0f928e0d216921f993"]},{"name":"onnx/decoder_model_merged_q4.onnx","bytes":771821,"chunk":16777216,"sha256":["97a9351ca56a3e736f2bd9eac33de321224e7b0f97fcf30c7540a8b93371f699"]},{"name":"onnx/decoder_model_merged_q4.onnx_data","bytes":2097044992,"chunk":16777216,"sha256":["0dc2cd8e16a646aa492262256c8fb720f9ee1a420e843f8031460fededb5ddb5","735d74151baa1c6ea877c05243ba87e7210a1ad5187ecf1175e4e89226199e71","ce501be3d5154b37c82d6a9becadcc3a3c065c634911f492e0d9907b9e995009","4f83ca7a925b5c3c1bd99e136083af6679cc6a3a3badbd2b0b880c9a4b4626f5","8681d1ef0cfb3fdb3cc30c0b1d1b11356961da090b3e9496200348c2d89b68cf","fa4176f9fb6907cecc76bd4983e5f7f611a1376fc2fb2b42f127e1743ce4cc46","41da052dd431ecca3a0fb2677660a9bf26fb50fd70cab79c38797cfb9ca6b1d6","cb28ca7acd96092dc75b40ca607cdc1b6c3e26c7140602e1b6fba3557c374948","6e47aec704855ff025dc1195e4c10032ea4b44ec24da99007690cdc3fb500733","df1a759e16f916677caaa11ce5de1b4990f698b68b67d343263cf8eda1a76075","889d1c8eda816941e3dde1125894e4ef5027df33fba36112a0baec92835d0630","aa53ddc458fa84dfa1a2fb4cf3457a523c99f7c96f0045e482ebaae6c1dba3cd","0da01ba2e8cbe3943c76f2d3c68fb8dd7eefb5be9fb045428f090846734fc243","7147ee85f43c44c8c926e6ca5517120101bcacf0c9f6ed95c6986741c8548832","711a3b56479b8ddd93fd13552dc21dadb5bfcbdfc3b42f0f476a980827f93824","51e342e46c478bdf6d4ac2c635847ea68c68f3d36f2634c1fd2d10172b2241af","28573deaafda824ebb4b22ec6a4c53de373b9a42f2161918cb69f91985fb73f3","c114118aad8f2f84c2d85f6ea1f451c63ef41c90d3317f0ff98a9bc9dd717ee5","8f748864c4a66653e6d733581111e3e7be2a2f95ca9f72b4308f185f1ad65a54","047ebba2298dbdde7f7f7ccff026638ca3a08d1c65344226d254fc984b4b0e6d","9962aa6cfebf9a9337660526fa2e7c436260573dd15ff74c828286038cfa3396","e2ff856802d730ab72a025d0df0f04b060d6b3f442c11e4bb5c0bd2b60619b9f","2dfc7ac164413acb4ac6551809327e1fe4e3267c2837dccae55aeb56e2e4bb51","a3530ccced5522bd7a5801ede03f4cd7aa77d1ec8f665ec8f3cdc772362cbec7","934d26b3a3f06ba09fe182e4dd8b3e6a8c39d949e1002f0f9d21d6432ca491d0","132223eb29f78a49492d8f49f2f152633643cfe623aacd8dd5d78be357628544","c4972a79a2a7742393c6b5e6c14f7c45852ea60cc9e784397b8e9449f45bdcf8","708e20d4480a30ed2594fc3d537d90d55ec532eae608c9154528f5e99458c63e","14996aaa56ae57910d8c5a3982ec9faa726fb028c22d995bae3c44c71e935a4b","f241d373ab64697f81ef7e11d6d00bb3af5c6a9dc5e249f49b278471d947653b","9bfacc7ee0950a52a3e997a6c908552d4c9e13c5b42e0560a9fc22b78db76e03","90107645ddeeb9b2480c06dd912b93a3861e9504f5302bbe12925c41fe68bebb","1030dad942486fe9beb474ff001b74dcfc8499811bd8d66b0f347c8699afc3e7","8b9fe7af32eb80d9d52830f98d1e44ab384bb5697ee291e079a01dd7c934b309","e2521d47e91d7e02d3a216e98aabf2d0656383d52e00dc6238ff20cbb67b6bf5","d724ad13f85c1aef77f4c9582b06a9ed72f2ba2d6d746024d10aac1be5766014","9fd95c73ea9302f747559a92c91fdab0a9e5a6dff152722335ab7f543a56f24b","59f24ac5eaf48cd35472b7fcf2e382995cf102fae89958b4ea0f521de88f60fe","324646d0bc25b36e93c02c9a2b67462b825a3a7f6af8e7ac564789e15bef8be9","73f152945855bb01d3f73218cf631990209cfb9b287feec9ee58e15a6b22c4b1","08d9c0bc603ddf2d165c0413919a7bc52abdd00ff40439733930974ee2827598","a7837da2ae7f72da4d82203075f06bd63c4d3ca4a0f113657a5bbb2adce52fec","6ccb240eb274fb7e308d84884494dfb43cd99ba60aa877a4f4cb7c1e66598e95","1ffe225d556bfc0d131d54aae66558b0df43205050adb0b3784c1f8ea7f8a8ca","aa5056e68b0891bb4ef243c753d3943d965eb1bafe00e0447e06e0ea961fa9fc","c160c47cee45e0913f30deec2cf3913e889aaf2825ed148152d954ff7d5003e7","f658b818d33613be84b8d1911499d0316c8aece71e04e78c46017902061d3255","88aafb28b0593d91ad0696b72921ae2b23402dc1bb042ef53195302d4d552ddd","50e5edc011c0b9fecf643197883bf947e0e0bf24224e4e959bd743af818c9a48","617efaed5f99a04f58c309480eba77aa849391a7ca5903e26409e9f5ae837873","8c0baf1447f0a98f71fa40cd7272be2851c28dfc58766e07af35b9deda1fd69f","e92f198ff964264bf414a3947d718a5e7f99c612228bf988183c374097291ebf","4649a6411deb30e266fe40b32feb23ca761786ff913a39a85a3c98a800c4e902","6829c5c27b92f5db9425cc4590e0f2d2a22c3d8538a584c8871fa23e20b9a42c","dd7252e91cb49cc0f057af091423bd50b5c436091e7430ca1cc6a6e22f8e16a4","8e68dcf3ff13e3f8357a5d3262f19728ab6d031f97b1a1ee6e1aedbb928b05cd","1b718930a69f31b11d9258b88242424fdb4aa099585489901b9d3a936c587433","24d6c711dd76872beb1d5c03bd3c7479055fbeeed79631e052174ad4387fa22b","235c686bf598e39f02804d51d72d48427045b0cbbd308d35c21d2b793a304f03","c62146e3931130b6b90473f50c9566551d49651907002d10d28d005c8a62e3aa","3edf7e4225cd3df006ba78fdaddb5abab207c49ac3d68980cf3dd7372c7a3cb5","0ff36dc3152d5fd9bf238665d47f5a8df6ecaf877e219799061955011c41622c","92cd39554962be5cccbd7d71bcf1a9a4eb2edff8fdeee758f97c50cc510d1bb0","92b74b7e0a669420e6b9f8f355aab3c4cb2195cafa20fdd80d96b105e1770673","0520c473cb4b099781b5cbb95568408f52ea9f73045750afb8588d1c009d6221","7d8d20a1fe2d5c2f13e24996f1210bce10f41f775880c9268416f2926ddd72bd","4181c1e57a8220804382c4aef0177140e054aba1cd4982a634b204d4694eaacd","673993e115d8988111755dd669cc7f3de6fdbd1db88584dce59c08792494c962","c3ff07a640f9e9f54e1343f8a22df63662cc305a6c114389eb1d5ddabb698c08","334c1a1bf9292bef014f52c82b570051cabf82d7622fd4516d55ecc678ab773f","a8d45e5b0974294ee7973e893cde5eaf5c17fd948629fe8194b12f7b3bf1fcfc","fe8632e841fadadbaa61dfaa819580bcf007322aebefeb3a2034c10e50dc1a57","78dd739d82f356b7fa6e03cbf3d1f6506d465008506c7f885b48790990c8c936","fa21a707f3b6f011cd3ab6342cebf1505a4cabb1361e7f476432b0f262f0f4dc","39a262fcb5136bbb85ce51dc4b0048afd4ee8bc0d29dbca4130efb18ba3f7fc0","44f371d868a0a3c9a6937580b75fb0d50b0e572ddbe57a73129da9cadef78061","326b46dc1562643ab32f83255d240ed9852e4efd436eb85e0ea0db051e08a219","d0a2487eaf22292554236e1244f34ea3e508954bbc6afaa750c45636d6c74649","c857286bb799adf886d3edd7c122447f44aa7560d33fb525bd65ca4692209f47","c49e7b6da86293e26bc50b7da48b0450a45fbc3c604a928274df66a1d21b2436","827abc0cf7104549856220705ef8ba955c8aac762765e3f3360d082025faf396","4d2b416cb1bdd1b9a602baeeac83a877236343d4da2177cede2fed4f7b2ed884","a79e26ed3539d95bf818177790c46a38d86718ac0a02fc07dbda9e9538eaf584","48b3c78427d3b0b427e8c96f3a9a1367213a14ab0b0de523a0923d95797a7d92","4c4023778d2fcd4141f82b88e0adcdeb2b64e9d3166402112ad8016250fd33f1","116f6253184fd9939e7f31d713152de5a20d242d02de31c62645163a6e2229c3","08970fcc9947ac1e957c5d3ed7e6bdedad9799b46f7b9159a45f22fb5b248805","76d2a638fc9b42eeb28fd00ba5d6cd9c7c6c24a39f94222a00c8b75a507c247f","474b6af1d7226bd8d1bc088ba96fc1163c76aefa1c5500251d04de798d7aaeb8","2805271780f9c4666e77ae508436323d4f722e5d39ba6a074b77e52923b04ae0","5730c4a390cebfa08e4c97ba89c1a181224238d45b01849647c2eaef18478a07","04d304b56d7275c6da49b6275d1743ffd0ef76a5bc35f3527b843af8fe60af43","24aae9da9ec02dc3de48f0774e51eeb498b052eef9aa65e08aaaae0f9861681a","7540a0ac3d042005438e49c36bebb57d05e1b0502f63c4c8b835b3b3622ecb4e","686a55073afd0a671f0234c4cbf35c25a090b041d248a0001077cd75dc7305b7","470823e75b740aadb147329bd0828a159033f898c0eda16b6cb3844ddb8000ab","5c04ce1e64fa20089aadcbafa9dfa247e295c0b225dbeb1f63b88cfd91fd2b1a","710baeeb1ead23ec09d993e5892ba0c693d2250bafd40542923fcd25f6b734e2","f4db59d8d48ecaf330a0982cc7d07a70fbb3b8bf0308339d1b845a1b0bf05dba","5b8bd69266bd51d3af5077ea14e145ea5e309bfcf35a005b1d67cf452d8602a5","7b08d3aa114d25136d4672da4415e3a0254ae1a899eeede9c9e95a4ebb99f372","cc1a0aa8884f77ac699021f425804d864189a2726f3154d100ddb6873fe97524","353ab837cda882a0b4470505f6846d566a04a1e989ed7a6e8e7532236e2a3cf8","76d122020caf9e1bf3405aa91526d831d852fa8d706165cc49a48148f85fe4b8","f8b50c09e4b75c8d1551636fb0a810b9c573f461e6286de68a788932113df7af","e6a78b5fa04bde7cb6f8d7e4691105de2082f6b7de1754e44b588773053b8f12","04a81fabbd821cdde9276b53f66e338f6f60b4bdfe55579be57aa8f7de503063","a1b006901e2b214e8e445b43b53e7624f33aa1750617cc8fd153970ef9d6ef17","db2a81cab8ee7c569b161c63d85d04a2679e0e22b550f7ac599ea5f4f8e94fe2","a83fff5b61e1e4b2fa23ad642ca6393dff21faa83514b4f9f94f052efaf9c7b7","575146479f85277234dd62c58e8fcf71119c8c459122844b28c96ecfe0992b1c","82a53f8f4a9cbee0fe299f4ff74b5520ecc3b93c8a72b81268f53328d1c5452e","7cad58b45486dee84288f6f01910ab4bc79bd1e70b5dce081da27f1408543365","f1e9b48cb9fb3871608fb7c2097a2aa6d5088a48d1c16ba06524fff9e0f5df4f","0a2e3e39ded22ab6a143f49b2e874525d2a4983449c6e1f47e97e366c67f5236","2db0713619533cbda01e5b2ec1bbb7a7d2e36f4c9f3d047b7af0033748e53cf9","ca9de95fa60d7e480baeebb776c09008581035621006607b3ef378018d84b0f8","8990694bb7b6ed40655722c8e1f2b616d1d9bc62744b6d115387de7e8394f450","cd2523d9478d935dc1212950410da307ffab2d5a46189a5a1dce99846378b269","2bb2969bc2eed0c5f3e4160ad600eae6c99f4eda2cb934f41e9af74f8e3d0bd4","67b8e0950183445a6309abb09b5ebbbcc0538d457e0f74b70dcee2a7581dab9e","8a87a119f0113a1e81c8b1e0296b72437e56ddb2c5f08754e164c9398314a8ac","67ccc26612a565f258d3a70738f65d37502c9131f30aecec58a15bafaebdf5ba","01e567ec7a6b3cf749b4b1e3ac9699114abe600090433533d266146abc43f8f2","d4d91c8748389f11a1659bdc6c12e5ce6ca73c0730e0ad883fbd997879775582"]},{"name":"onnx/decoder_model_merged_q4.onnx_data_1","bytes":600476160,"chunk":16777216,"sha256":["388cd8143d2987fc82ef72cf51caae8a511f57d939e4cd6d9d2d4ec33fcda877","1a2f484637d274e6cb84e04ab8e1fd4d2316f687ab5ccb41ee9ced74256ab1e8","68e0218715d71585176403918b3b967d07006a2763138997c65ff6b08d51af19","91749daf0de628d36ffd3a76b619c7f8a67c6879e17e9ce5c775d3d43f796ace","60c80d0665caf9a17875248d4e2450e3081b9f051898644d9081a95313d9526e","60b14f08104f1d4f982897e8286179b73ab8b76a0f16c0084713fca26f055e03","4c04e7b7365e9071b6bf95884e39bafb07705faab0f99dda8934d8be02e662ed","2a14111c51f46312157fd5a81a8894e9dfc2aee0a0b466c136cae74e0764b619","2b9994f2b255514cce089d1fddbc4ee4a56d17f244b56e445051ef1ed13243cd","957442e79beb3da6388883e356b28b7e54e80aadced249fe3cd7d43571a4ea4e","ad126aca3f3e6fc43d8cab4c48f226bf2c29c2ba7b07c1a9a6489758c688bb9e","730620f3f41e1ecac6c154d2a557ef995454e9b7b3f0685e2b5a55c7902090aa","1d77f725a174bac3bbfb46aa9e01fbb3b9a43e77d3012c86a3e13593c3618ad8","2505e4875ced434cbd3ce90e6286f86bcf78319675ab7601a6e124242668d479","b9ce18e1dd863f1cba2a9c70fa1bfd3fd7d2644b3cb09c911f0e25f01e267234","5eecccd4db962594aa5c8458d23c5285c38a001103463bbe7b7ff3cb96fe7334","9907b77aa46dc112bfea22e91e26ad1b73efc85de4db1f7d4a7da59ab5298cc5","ab76bb1d05005eabe74988854000f90bac6601ec19e562a7af464b4f9d22e8e1","d1fe0043437b6a35ce7fe8602e3e93d29bbc3a29c26a30deb28aeb491c645d25","ed7b53c8c3a1edf22b5e9c9503a2aa87cc91ed3295c0d755f79b93c47f6f1a93","376eb455763cd50cf99da8e1dff2aa7b7985169d293c20e94e8f9e44038931c1","e0b53523f3113fea0a114e1a8528e4d2a4eed594de2ed8a04bb99b15cacea3e0","c57e8de129f796e9415147858f9e395e20bc04ca4f1743ef96dab4f55c785f8a","c588aa21502053065690deafdfdec8e71d24af0db18dabb78a321743bcb2fde8","28d9e88d1bd4b3cd2ab2b9e3170b41a5a800710d85b3fb58fdc001c0127a5d01","92de4745ce7ea40ab401e8f38a95b41a169b1fc031184ef2b62ee6278703ed35","e11cfef2981a2847d6156406807a15f1a266ce441d01e2d9dbd5e9117054f199","55fe3c7898417e22225533e849ee290a6e446cf1e8bb8e92ab73d1a7eacc661c","d3b7335b55260e25ba5b0ab51c3aa10fd3c74b450c1fe7873b5bb3b27fc48f3d","b0d5c5cf665a75466577f99a77813216cd5e578522a27ed54cc02bd1e4792bfc","ed9e02b386f4aa5176b60aeb373384b8d8f09e255c0c7a7b783516ffbc0d70a9","d250e8524b6f414bbd6711ef6b1b7a3bb230fc5c0c99fa2f2947b66b42a19f3a","0d7a33da6c34867247df7ae59967c145722cfaecc9f95663114e2b9fd34ed88e","1f7e5031056010014822c496155953d658a41f930f1d6a855db415a2909071e5","d641bd4f260215e46d66db07ca247d3ff306e69d9ab8c90f8330783931c90b7f","8826232d97a19b21e32e402f11c1a5b11f0dbffbb10fc96fdcd937e55c8fa1af"]},{"name":"onnx/embed_tokens_q4.onnx","bytes":857,"chunk":16777216,"sha256":["b72feb6947db92d643f70abc6a4d3e5398a9535470a97685e3b1ab3b05047146"]},{"name":"onnx/embed_tokens_q4.onnx_data","bytes":407244800,"chunk":16777216,"sha256":["9fc40131eac357c2cd79f096ac7cf8240e8a6cbf4ae392f112de32fe4307c9af","e2c249b50d7985da63329db04159beaec9f5a8b259bcadd37ad633652fd781dc","2b420895ac629ee0c21316066614dc1e45a483488b6d1ceab619bd460b8b0b28","9b5b5674b3d7d29f8914fb419933f7f8ac85f510509281c7c01cd6711d15ee21","0948af2a0ba3081aa4378c314bad5acfde4d5da08c10186be2d2dadb92dc6a9e","20a67edc0be177ac74c2de5108f8cda6774af0cdc3250e21403b23642989f449","66dab6a3f08868566d4f0b50e18243999e6b8894f839b49e6a296a95d3332765","d036ac5429ab728bacacfec261f16573bdbd87220cde9cba4527cd359ad82bf6","732be9049a23ed6cf62f388d02ab7fa3de15e4e8af76fa0a243de50f00a03f36","44c897f045e284e10a7fe18102f959e093417ca1bd037ae795dd404018593894","0ec6647d81bfc32180df632d592023c546e930e69627a05f9e0116665d5c6650","9135cf496528a38f3f9029421e2a9249630a4d65684cf1a12edfd3e6fbe5c823","0e895bd0087c7c5d32dc593eeaacbdc9467aa189850f029d51779719c9c5bb82","8b15e1aced5478730f8e626bb9e1658ecb3a75a437b7ead9784c98f8028e5988","fef5b0d9faa992cdb602a506f5ba48d5976a08bf5735215fa18b0464c5a4a6de","11175b1a17a21eb9d36bcb0cf042e193c9ddbbdd734ba3d4f89c835bb8d9d878","f5debe8d24fa09867ca847b2711145d68cdfd6551728d029b3030e8834e94336","d93fc89e7bf76a9298d8d3b16691390c2df1285060502dadb074b31a2d49c185","762c21eae5b34f831a9bdab1eb97f512ed4745c8ba1fed9c3db8c34fd1ddd7cf","254ae4024a29426a6d6f03630153888b6161ca917de38ca42ce4b6809c5828cb","3bfa70d7e582987a1daf634ce61f294378217d8a1962fc96043c4ba53a8cfe82","5b8653367b12d64c036591c8071b50e323eeae9605bb7dcdb80e01064266b57e","ffb713f86bdbcb4521803311e4d7ac7f03baf24252c04c83157ddb5d096303c8","f85e03690b113227d0799618143f8fa18347df797ea86f8f068c10e523801771","2c9c8b7e2a7e3b198bdf477f9c68d496f722aa9b129b2a4c08dbba2642088bd3"]}]},"small":{"name":"Qwen3.5 2B","repo":"onnx-community/Qwen3.5-2B-ONNX-OPT","dtype":"q4","revision":"ed446636739bf426e73c5a00714fd8e010d36c21","files":[{"name":"chat_template.jinja","bytes":7755,"chunk":16777216,"sha256":["273d8e0e683b885071fb17e08d71e5f2a5ddfb5309756181681de4f5a1822d80"]},{"name":"config.json","bytes":2993,"chunk":16777216,"sha256":["b028de63b0ed8b37107acaaf1475d40d6d4feb5721153674e7d1d0bdbfd0f258"]},{"name":"generation_config.json","bytes":248,"chunk":16777216,"sha256":["dc0cbe66543f310896469b7b1448af792f403293a1080baaf04d586c57b23e48"]},{"name":"tokenizer.json","bytes":19226111,"chunk":16777216,"sha256":["5777a28a6fd0da82f5f5f83771a15680679a8f7192497ee8f1725879c6b1f965","fb3aa13a89bc7ab7e8345be1b50363758b1f64a21b809d0b02c5c70c68049458"]},{"name":"tokenizer_config.json","bytes":10069,"chunk":16777216,"sha256":["5dcac2c1306b11d1e18ec4c024a174bded2ca3178ce87b0aa590711696407f3d"]},{"name":"onnx/decoder_model_merged_q4.onnx","bytes":586260,"chunk":16777216,"sha256":["8207fcf67d692e251eec7f24868be5b753f402fb84a259eb4578253692701405"]},{"name":"onnx/decoder_model_merged_q4.onnx_data","bytes":1207357440,"chunk":16777216,"sha256":["71e2cc0846e8ca70f93cea2d2ecc99863876d91e9313e61210027c12904263eb","4b33584134bc55321fcd9288c316b368e46027dca55dab9d0fbb346f5642eef1","696c3ab225d4689d633e17b446a0de7d1574d00df86ef750abb7314079118282","0ceb7e77b91f3b36fda6e80542a1fd8703b0bffe66af5592aa4f39afbb313069","bb74bb5d640597a86cafeddb1ca7020a330999c22a01c4cacd47b85036845bea","fa47b71f39cf5a47b53b062eac4ccf25be5eb1439402324630c14727f107494a","981c1909ea7c8da2d6eaaec0eba473acfb03dc374f22173ce942d407e0f323fb","d7e9df95a564fe930a3bedb04fba743c05199c8942cefe8f901f65aef4afa4ca","a943102297943642c2da4399847897038f5c7a7e59c0dc94cd37c99762f1fc90","7e1f175a9abee17de218283bce749cd7d6fe6c6873c67a6d141734cbf4339a68","43ae87b0311cbb02d0d28eb3f7a4cb5c6b4e739bc110ae1e26bc150709807691","a051474d2725bd304e90f85b34512a2ed36f78fda62af94cb8e8b6ceccedcdee","ebdc604478f75fc9135bdbc848cbbf22787234c934ce9506db15f798b9b5a9c9","9800df9cfec8a69701eb61d53ed95fc43946f7f53ebf3ce342055b0500d632b5","ba9391833c0508648a15e40a11389e36def9a5c33aa6ad1871d38b9b47733abd","b0d438035c220ac14797c1c82c9449cf25789ca38cd8d1f35a4dff106eff5649","1a08c361ba71e42692c08a7871ac19fecd655416dbafdcbe36aae084f2069abb","84d8bbe1fb74b2d9bc7d30f83bbcad99fc473418900bc3144711d177b11c2758","6bf5efcf169d1a2cfacc9c436b5027ed1c029f758b46c9b18849dee6f5505d82","b5e08225156db796c0dc49d07f0af44291b0971ae5423d641e4e1c3e1a058f76","6c35a4f357df0c0560c77d3b86938b5fc7429bc6a2566ae499d86e092f39390a","2fddca14b66da6b2e3c53b0691581cee742744171a88deed82ca6dd7a50b14f0","8ea3d778e01cc123112e74a72a932e99552d41f4668c9025a989e1a398e54335","7a7cd493a5ea39e2b582e55b140a5750e94ee437b0dacb69439c3cb3483f47ea","7b138b7d36dcee90ad6fda14241b6f194a837f071c3a32280f381e2c6df0f054","011c16e6d3cc1c690765499e488673ca560b70c6070b572a6a084adfba1d29dc","6e93fbe1764f5ce18075229fb123a264888efe7dec6498ea475805b683876004","c442395bc656b29f2a71d5ccfa435b1df0e3fe3d7e5656e5d685f7644b83272a","83d3c88ae3ae22a0ed05e7256847146abdb314ea9c729bf027b3bc091f26caf7","9475ade0cf43b219790ed0d2566e6c4d273140a60a2bbc3cd4be7df7f39cf2d2","1680910d7ec203f8de5664975381dec6b04c7d78d4b2c4e730bab37c3683985d","77102872fb3019a0da566b4dbf6757ae55d48dbbd106e94f199aae38f8aca3b7","042b109edf979d8e522fb1248034d8e71e1f878b510ddcc151bfe182952d5a8d","e65a5964b67db815a51af1617244ddea7fae501beb2c3747301c17088feb635f","bb79fa0707fa67ba8f86b78440a318007d1397cca0b910f13c5349adade8ba80","0b0eb6e41146127da05c76a1308f5580fbf1453735da5b5b2153f49de5de992e","13fe9a7187bda531de2f1d10adb67de3968515efd072e5de79ba541dd586a561","38aef07ca3b099f754b5efe8095de296af19a9585307857f3f41c1226845f556","2d2e8ab7b1078fb866b8e21c5421633ea20afebf398edda68244cccacf66e61d","41f7d95a1c1ac1351dfa6243346f790e6329f853ed269636b06c7ae065ae16b9","a96bbed187b095bd3fa076a3be8d6640932064ebe0fd48067d61c8b39a7aaec8","a44e3734e79dae80f57b95b649db1aba25f3c62c66bc87834c396040a932a198","3802e9e06d23387ae63a0ade9cc620c11ce298c886caf3f50cb2c0c041468746","cac967e4ca5dd25e36ce6657dd0368fa109edb779e0429eb0131bda3bff0256b","e365b31d401906788c4f510fcdce2bad048f2f9f46bcf5c3a703f0796bb97a77","f2b37024fe9952cd2c5e386a95d51218e461f221487cbfb898da8cc2cf0382c4","1e99659eb3dbb95689dde9a342790bb09d90482d1a4640774af75e6bbffba045","a2f61bd100dcdeb422d76b2cc463e27f53c3f19de474b4d19c89272d45d9bb32","bde58535cfdbd1c68419a1ace03a656758fe22fb284367a3032fc3e926765977","cea9718ca5035067aee4b7a58e486b12a9218c7e0b0f4628ea188b0331b9e910","20ce0cdb3f1b0193113c6e320cf36f7afe6d6e32540f3c7942e5df8c2bb4cf17","f49e18fee851a63a9d9d2d92170f4db3a6375982d66b9a7c4ba2d62631c50d8e","0b5e66df1a6b112d19ecb44aba111146fae90a78da76af86a6736db7b63f09ff","6b56e113969ff93332d559d4c8efac7b1d2cc9a94fe13c09d733f48461f30cf1","351c3481136f86f6e51c401a1af0d6375652715174083081e405f6a904ad8ce4","40181f9248a38b270133d063dc7a5c0ec0b30031dd2802376ea0457ccab68f5d","38dc7cfe61ee1c69bd86797e1427316c195e35b2e5285f5007eed67dc41ad9bc","381ed8506ff4ef3e417222f53f683b0b8ea198f267ca00bb762d92552587a315","fd46aa36653bab0202a2b038ec71c5bf876ed6486c86485f8bf43140f557d1d9","fcf57ad83ac3f9661d13cd388a6d27426a649913399617b216fe77031fa7c108","4500759e56b461bbe3a6f00335e7c834cf575529abb95f8c8e575f667872a2c9","ffe6b0e798aa5a29d96e9cfac0b4434c674d3501bb36e8552588de8292e4f4a0","6a0b985d0b4b485684809257cd296f7e8745a8060cfef1cbe6ed9c7554c4c743","5b5019c2389ab664943abce23905038f1567f6e25e54b055103299b2cb70553e","92ba8f8d0e51236ab1592e5cc9c4dbef5cf28182570bbdbe81e8668bcf24b4fc","811a608fa7543791218fe2a7e10daaac7b8ab650fe3841e158058db3d32e06db","f242acd94d041f7fbfaba6eb4bc2fa50eabb235de12984166c20e5ecb271fe52","6fcf8b16234ad5b5ac4b743e5948d61fa74affe7c314afa2265a090101361c27","5aa7d339e2b56e3987aaac0c3b4127107e57974fb61076e1252df48337cb2cd2","338fe793c8e28ba85f14e91059b220ce0ba0a583c9be098742d794d433dddd7a","3189c299d662783b99d8d661400f925baac0934d685bfbc49ef1aaace6068092","5cbf1b98fd392defef81e0735637c293594525f04142d8a302ba772be192d2d4"]},{"name":"onnx/embed_tokens_q4.onnx","bytes":857,"chunk":16777216,"sha256":["0255dd844858758f452d9678f1e2c91db178f21b7da254d29b12e7fe3d23e305"]},{"name":"onnx/embed_tokens_q4.onnx_data","bytes":325795840,"chunk":16777216,"sha256":["161b6d359779b7e17f4cb47df46e52bd0e0fd32d69462e4e991fe650aced519a","f9c334364506bc62a75752513f7fe25ef07d1e87c4c89617d70f82e1d515586f","e85f5974788914e83236088b82e9a89fe1e9442c466f332d75ec49bfa312d6b6","b873df3a1fe9c8e7610fba0432f1bef2e74f7114e5564df5efa64ab32cbd5792","cfd2237a19f232e976ec16870ffa7485529b944d37fade31e67208226d55e786","4a93f65d238076c8a1d27fb085c64dac83cf4bc69c55571a728d8558019e3fde","c7bd8c3896e58b10cd70cd873bf638c1ede1e6f1620110dd2b9dec93689da6ab","60524a468577e075081a3b7775a3bd0b389c3d941e622434d33a7e775422c814","5939e609982603b35abcd4626a853c8bda27acd7f2d3fc4e8f6e3154abc4bc81","dafcd9b28d113a8902be8ff2af1a28b519a8986eaeec24e25f788b1a4aa45e45","30dbeb4388fe2005eccc8d823cadcc033e0f5ff6b24e572f3c38b429b99e3f48","85e44fd1ae93a39447eaa3bf185bc903d3d04f52de3f80c62a2d829191e6fee5","a3967d49390f7ce76e6b58b9207be0d47e6610516bf9c93732db26b8d3b189dc","6ba38ccbf009c86f707f5b0eeca9bcad5d271e111006397270cc0556628a5e60","1209fbe6b72d65aa0c1adc33741f390796ff9a50918a5774d5de69a36e924f11","71647ee572f9150283bcbb61a010c9361189ea602f0c4a4554fbb44041e82278","c2fa897d8403daed0d94411f50d49e1178a7c15477425fc99d395abf98169abe","8b1b10f9c37c96f32ba89018a2d9a72e6bbd9ef1f2ec752920c26de7d784f496","862a20484e1358606edd34631d02667b7f340bde6041c3f633a3cf995c98ffc2","09b4877428279923159bdef9bd818b6d8fe47819f61220ea250a057fef8956fb"]}]}};
  const IDLE_MS = 10 * 60 * 1000;                     // the model stays on the graphics card this long after a script
  const HIDDEN_IDLE_MS = 60 * 1000;                   // ...but only a minute while the page is in the background (a game wants the card)
  const LOAD_QUIET_MS = 5 * 60 * 1000;                // getting ready: give up after this long without any sign of life from the worker
  const WRITE_FIRST_MS = 4 * 60 * 1000;               // writing: a slow graphics card reads the whole text before the first word
  const WRITE_QUIET_MS = 90 * 1000;                   // ...after that, give up after this long without a new word
  const WRITE_MAX = 1700;                              // the most it writes in one go (tokens)
  // the graphics-card build of the runtime ships in two files: some web hosts refuse files over 25 MB
  const ENGINE = ['vendor/ort-wasm-simd-threaded.asyncify.wasm.1', 'vendor/ort-wasm-simd-threaded.asyncify.wasm.2'];
  const NO_ROOM = 'Your browser could not store the AI writer (it needs about {GB} GB of free disk space). Free up some space and try again. In a private or incognito window, use a normal window instead.';
  let deps = null, worker = null, loadedFor = '', idleT = 0, seq = 0, libP = null, writing = false, lastSign = 0, lastDeath = '';
  const pending = new Map();                          // calls waiting on the worker: id -> reject, so a worker that dies never leaves one waiting

  // downloaded from the pinned version, but kept under the address Transformers.js looks for ("main"): it checks some
  // files without the version it was given. The version a stored file came from is kept in a header and checked.
  const urlOf = (m, f) => HF + m.repo + '/resolve/' + m.revision + '/' + f;
  const keyOf = (m, f) => HF + m.repo + '/resolve/main/' + f;
  const isKept = (m, f, r) => !!r && r.headers.get('x-dsl-checked') === String(f.bytes) && r.headers.get('x-dsl-rev') === m.revision;
  const totalOf = m => m.files.reduce((t, f) => t + f.bytes, 0);
  const gb = n => (n / 1e9).toFixed(1);
  const hex = b => Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, '0')).join('');
  const within = (p, ms, v) => Promise.race([p, new Promise(r => setTimeout(() => r(v), ms))]);

  function init(d) { deps = d; }
  function info(key) { const m = MODELS[key || 'std']; return m ? { name: m.name, bytes: totalOf(m), repo: m.repo } : null; }

  async function gpuOk() {
    try { return !!(self.navigator && navigator.gpu && await within(navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }), 6000, null)); }
    catch (e) { return false; }
  }
  async function storedBytes(m) {
    try {
      const c = await caches.open(CACHE); let n = 0;
      for (const f of m.files) { const r = await c.match(keyOf(m, f.name)); if (isKept(m, f, r)) n += f.bytes; }
      return n;
    } catch (e) { return -1; }
  }
  async function status(key) {
    const m = MODELS[key || 'std']; if (!m) return { state: 'no-model' };
    const [gpu, have] = await Promise.all([gpuOk(), storedBytes(m)]);
    const out = { model: m.name, bytes: totalOf(m), stored: Math.max(0, have) };
    out.state = have < 0 ? 'no-storage' : !gpu ? 'no-gpu' : have >= out.bytes ? 'ready' : have > 0 ? 'partial' : 'not-set-up';
    return out;
  }

  /** download whatever isn't stored yet; each piece is checked before it is kept */
  async function setup(key, onStep, signal) {
    const m = MODELS[key || 'std']; if (!m) throw new Error('Unknown AI writer.');
    if (!(await gpuOk())) throw new Error('This browser can\'t use the graphics card (WebGPU), which the AI writer needs. Use Chrome or Edge on a computer.');
    const all = totalOf(m), room = NO_ROOM.replace('{GB}', gb(all * 1.1));
    let c; try { c = await caches.open(CACHE); } catch (e) { throw new Error(room); }
    try {
      const e = await navigator.storage.estimate(), have = await storedBytes(m);
      if (e && e.quota && e.quota - (e.usage || 0) < (all - Math.max(0, have)) * 1.05) throw new Error(room);
    } catch (e) { if (e.message === room) throw e; }
    try { if (navigator.storage.persist) await navigator.storage.persist(); } catch (e) { /* the browser decides */ }
    let done = 0; onStep && onStep({ done, total: all });
    for (const f of m.files) {
      const url = urlOf(m, f.name), ck = keyOf(m, f.name), hit = await c.match(ck);
      if (isKept(m, f, hit)) { done += f.bytes; onStep && onStep({ done, total: all }); continue; }
      await c.delete(ck);
      let r;
      try { r = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' }); }
      catch (e) { if (signal && signal.aborted) throw new Error('cancelled'); throw new Error('The AI writer could not be downloaded. Check your connection and try again.'); }
      if (!r.ok || !r.body) throw new Error('The AI writer could not be downloaded (' + r.status + '). Try again later.');
      // The file streams straight into the browser's storage, one checked piece at a time, so it is never gathered up in
      // memory. A piece with the wrong fingerprint stops the stream, and then nothing of the file is kept.
      const rd = r.body.getReader(), buf = new Uint8Array(Math.min(f.chunk, f.bytes)), start = done;
      let fill = 0, piece = 0, got = 0, ended = false, bad = null;
      const seal = async n => {
        const part = buf.slice(0, n); fill = 0;
        if (hex(await crypto.subtle.digest('SHA-256', part)) !== f.sha256[piece]) throw (bad = new Error(f.name + ' is not the expected file (its fingerprint is different), so it was not kept. Try again later.'));
        piece++; return part;
      };
      const body = new ReadableStream({
        async pull(ctrl) {
          const out = [];
          while (!ended && !out.length) {
            let fin, value;
            try { ({ done: fin, value } = await rd.read()); }
            catch (e) { throw (bad = new Error(signal && signal.aborted ? 'cancelled' : 'The download was interrupted. Check your connection and try again: the parts already checked are kept.')); }
            if (fin) {
              ended = true;
              if (got !== f.bytes) throw (bad = new Error(f.name + ' did not download completely. Try again.'));
              if (fill) out.push(await seal(fill));
              if (piece !== f.sha256.length) throw (bad = new Error(f.name + ' did not download completely. Try again.'));
              break;
            }
            got += value.length; if (got > f.bytes) throw (bad = new Error(f.name + ' is larger than expected, so it was not kept.'));
            done = start + got; onStep && onStep({ done, total: all });
            for (let off = 0; off < value.length;) {
              const n = Math.min(value.length - off, buf.length - fill);
              buf.set(value.subarray(off, off + n), fill); fill += n; off += n;
              if (fill === buf.length) out.push(await seal(fill));
            }
          }
          out.forEach(p => ctrl.enqueue(p));
          if (ended) ctrl.close();
        },
        cancel() { try { rd.cancel(); } catch (e) { /* already closed */ } }
      });
      try {
        await c.put(ck, new Response(body, { headers: { 'content-type': 'application/octet-stream', 'content-length': String(f.bytes), 'x-dsl-checked': String(f.bytes), 'x-dsl-rev': m.revision } }));
      } catch (e) {
        try { await c.delete(ck); } catch (er) { /* nothing kept */ }
        if (signal && signal.aborted) throw new Error('cancelled');
        throw bad || new Error(room);
      }
      done = start + f.bytes;
    }
    await prune(key || 'std');
    return status(key);
  }

  async function remove() {
    kill();
    try { await caches.delete(CACHE); } catch (e) { /* nothing stored */ }
  }
  /** after one model is set up, the other one's files are deleted, so only one takes up space */
  async function prune(key) {
    const m = MODELS[key]; if (!m) return;
    try {
      const c = await caches.open(CACHE), keep = new Set(m.files.map(f => keyOf(m, f.name)));
      for (const r of await c.keys()) if (!keep.has(r.url)) await c.delete(r);
    } catch (e) { /* nothing to tidy */ }
  }
  function list() { return Object.keys(MODELS).map(k => Object.assign({ key: k }, info(k))); }

  /* ---------- the worker ---------- */
  function kill(why) {
    clearTimeout(idleT);
    if (worker) { try { worker.terminate(); } catch (e) { /* gone */ } }
    worker = null; loadedFor = '';
    if (typeof why === 'string') lastDeath = why;
    const err = new Error(typeof why === 'string' ? why : 'The AI writer stopped.');
    for (const rej of [...pending.values()]) rej(err);
    pending.clear();
  }
  function spawn(url, classic) {
    // listening from the very start: a worker that fails to start says so before anyone has asked it anything
    const w = new Worker(url, classic ? { name: 'ai-writer' } : { type: 'module', name: 'ai-writer' });
    w.addEventListener('error', e => { if (worker === w) kill('The AI writer stopped' + (e && e.message ? ': ' + e.message : '.')); });
    w.addEventListener('message', () => { if (worker === w) lastSign = Date.now(); });
    lastDeath = ''; lastSign = Date.now();
    return w;
  }
  function armIdle() { clearTimeout(idleT); if (worker && !writing) idleT = setTimeout(kill, typeof document !== 'undefined' && document.hidden ? HIDDEN_IDLE_MS : IDLE_MS); }
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', armIdle);
  async function blobUrl(path) { return URL.createObjectURL(new Blob([await deps.localText(path)], { type: 'text/javascript' })); }
  function libs() {
    return libP || (libP = (async () => {
      // from a folder the worker is a classic one and gets the library as text (see engine/ai-worker.js)
      if (deps.fromFolder) return { libText: await deps.localText('vendor/transformers.min.js'), glueText: await deps.localText('vendor/ort-wasm-simd-threaded.asyncify.mjs'), worker: await blobUrl('engine/ai-worker.js'), classic: true };
      const abs = p => new URL(p, deps.base).href;
      return { lib: abs('vendor/transformers.min.js'), glue: abs('vendor/ort-wasm-simd-threaded.asyncify.mjs'), worker: abs('engine/ai-worker.js') };
    })().catch(e => { libP = null; throw e; }));
  }
  function call(msg, onEvent, transfer) {
    return new Promise((res, rej) => {
      const w = worker;
      if (!w) { rej(new Error(lastDeath || 'The AI writer stopped.')); return; }
      const id = ++seq; msg.id = id;
      const h = e => {
        const d = e.data || {};
        if (d.type === 'progress' || (d.type === 'delta' && d.id === id)) { onEvent && onEvent(d); return; }
        if (d.id !== id) return;
        pending.delete(id); w.removeEventListener('message', h);
        if (d.type === 'error') rej(new Error(d.message)); else res(d);
      };
      pending.set(id, err => { w.removeEventListener('message', h); rej(err); });
      w.addEventListener('message', h);
      w.postMessage(msg, transfer || []);
    });
  }
  async function load(m, onStatus) {
    const key = m.repo + '@' + m.revision + ':' + m.dtype;          // (the files themselves are kept under "main", see keyOf)
    if (worker && loadedFor === key) return;
    kill();
    let shown = 0, quiet = 0;
    try {
      const L = await libs();
      const w = worker = spawn(L.worker, L.classic);
      quiet = setInterval(() => { if (worker === w && Date.now() - lastSign > LOAD_QUIET_MS) kill('The AI writer stopped responding while getting ready.'); }, 5000);
      const parts = await Promise.all(ENGINE.map(p => deps.localBytes(p)));
      const joined = new Uint8Array(parts.reduce((n, b) => n + b.length, 0)); let at = 0;
      for (const b of parts) { joined.set(b, at); at += b.length; }
      const wasm = joined.buffer;
      await call({ type: 'load', lib: L.lib, libText: L.libText, glue: L.glue, glueText: L.glueText, wasm, repo: m.repo, revision: 'main', dtype: m.dtype, cacheName: CACHE },
        d => { if (d.type === 'progress' && onStatus && Date.now() - shown > 400) { shown = Date.now(); onStatus('Getting the AI writer ready: ' + Math.round(100 * d.loaded / d.total) + '%…'); } }, [wasm]);
    } catch (e) {
      kill();
      const why = String((e && e.message) || e).replace(/^The AI writer /, 'it ').replace(/\.$/, '').slice(0, 160);
      throw new Error(/no-webgpu/.test(why) ? 'This browser can\'t use the graphics card (WebGPU), which the AI writer needs.' : /ModelFileNotFound|not found|reads only/i.test(why) ? 'Part of the AI writer is missing from this browser\'s storage. Set it up again in Settings.' : 'The AI writer could not start on this computer (' + why + ').');
    } finally { clearInterval(quiet); }
    loadedFor = key;
  }

  /** write with the model: onText(all text so far) as it streams */
  async function write(key, messages, onText, onStatus, signal) {
    const m = MODELS[key || 'std']; if (!m) throw new Error('Unknown AI writer.');
    clearTimeout(idleT); writing = true;
    try {
      if (!worker || !loadedFor) onStatus && onStatus('Getting the AI writer ready…');
      await load(m, onStatus);
    } catch (e) { writing = false; throw e; }
    if (signal && signal.aborted) { writing = false; armIdle(); throw new Error('Cancelled.'); }
    let text = '', last = Date.now(), started = false;
    const stop = () => { try { worker && worker.postMessage({ type: 'stop' }); } catch (e) { /* gone */ } };
    let gaveUp = false;
    const w = worker;
    const stall = setInterval(() => {                 // stuck: ask it to stop, and if it doesn't, shut it down (which ends the wait below)
      if (gaveUp || Date.now() - last <= (started ? WRITE_QUIET_MS : WRITE_FIRST_MS)) return;
      gaveUp = true; stop(); setTimeout(() => { if (worker === w) kill('The AI writer stopped responding.'); }, 3000);
    }, 5000);
    if (signal) signal.addEventListener('abort', stop, { once: true });
    try {
      const r = await call({ type: 'write', messages, max: WRITE_MAX }, d => { last = Date.now(); started = true; text += d.text; onText && onText(text); });
      // 'length': it ran out of room (or was stopped) in the middle, so its last line may stop mid-sentence
      return { text, tokens: r.tokens, seconds: r.seconds, finish: gaveUp || r.tokens >= WRITE_MAX - 1 ? 'length' : 'stop' };
    } finally { clearInterval(stall); if (signal) signal.removeEventListener('abort', stop); writing = false; armIdle(); }
  }

  const api = Object.freeze({ init, info, list, status, setup, remove, write, kill });
  root.DSLAiWriter = api;
})(typeof self !== 'undefined' ? self : this);
