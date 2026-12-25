import { useState } from "react";
import { View, ActivityIndicator, Linking } from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import { Text, Button, Modal } from "soma-style";
import { FOOD_BARCODES, cameraAccess, firstBarcode } from "../lib/barcode";

/** The camera, looking for the barcode of a food. It hands over the first one it reads. Mount it to open it. */
export function BarcodeScanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const [permission, ask] = useCameraPermissions();
  const [failed, setFailed] = useState<string | null>(null);
  const [seen] = useState(() => firstBarcode(onCode));
  const access = cameraAccess(permission);

  return (
    <Modal visible onClose={onClose} title="Scan a barcode">
      {access === "loading" ? <ActivityIndicator /> : null}
      {access === "ask" ? (
        <View className="gap-3">
          <Text variant="caption" className="text-text-muted">soma uses the camera to read the barcode. No picture is kept or sent.</Text>
          <Button label="Allow the camera" variant="primary" onPress={() => void ask()} />
        </View>
      ) : null}
      {access === "settings" ? (
        <View className="gap-3">
          <Text variant="caption" className="text-text-muted">The camera is switched off for soma. Switch it on in the phone settings, then scan again.</Text>
          <Button label="Open the settings" variant="primary" onPress={() => { onClose(); void Linking.openSettings(); }} />
        </View>
      ) : null}
      {access === "granted" && !failed ? (
        <View className="gap-2">
          <View testID="barcode-camera" className="h-64 overflow-hidden rounded-md">
            <CameraView
              style={{ flex: 1 }}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: [...FOOD_BARCODES] }}
              onBarcodeScanned={(r) => seen(r.data)}
              onMountError={(e) => setFailed(e.message)}
            />
          </View>
          <Text variant="micro" className="text-text-muted">Hold the barcode of the product in front of the camera.</Text>
        </View>
      ) : null}
      {failed ? <Text variant="caption" className="text-danger">The camera did not start ({failed}). Type the number under the barcode into the search instead.</Text> : null}
    </Modal>
  );
}
