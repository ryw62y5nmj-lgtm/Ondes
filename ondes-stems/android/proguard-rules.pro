# ONNX Runtime appelle ses classes Java depuis le code natif : ne pas les renommer
-keep class ai.onnxruntime.** { *; }
