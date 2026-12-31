import axios from "axios";

// Etherscan API V2: https://docs.etherscan.io/v2-migration
// chainid=1 is Ethereum mainnet.
export const getLastBlock = async (): Promise<string | null> => {
  const rn = Math.floor(Date.now() / 1000);

  try {
    const url = `https://api.etherscan.io/v2/api?chainid=1&module=block&action=getblocknobytime&timestamp=${rn}&closest=before&apikey=${process.env.NEXT_PUBLIC_ETHERSCAN_API_KEY}`;
    const result = await axios.get(url, {
      headers: {
        accept: "application/json",
      },
    });
    const block = result.data?.result;
    // Etherscan puts error text in `result` when status is "0"; only accept a block number.
    if (result.data?.status === "1" && /^\d+$/.test(String(block))) {
      return String(block);
    }
    console.log("Etherscan:", result.data?.message, block);
    return null;
  } catch (error) {
    console.log(error);
    return null;
  }
};
